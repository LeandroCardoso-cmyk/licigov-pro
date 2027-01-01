import { useState } from "react";
import { trpc } from "../../lib/trpc";
import { domainErrorMessage } from "@/lib/domainErrorMessage";

/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03) — ponto ÚNICO de confirmação da forma de adjudicação do processo, reutilizado por ETP, TR e Edital.
 * A estrutura dos Itens só SUGERE (nunca decide). Uma decisão, uma confirmação: o usuário autenticado, a data e o histórico ficam registrados
 * automaticamente (append-only, CAS sobre o valor visto). Critério de julgamento é outra decisão (configuração do certame).
 */
const FORMS = [
  { value: "item", label: "Por item" },
  { value: "lote", label: "Por lote (grupo)" },
  { value: "global", label: "Global" },
] as const;
type Form = (typeof FORMS)[number]["value"];
const LABEL: Record<Form, string> = { item: "por item", lote: "por lote (grupo)", global: "global" };

export default function AdjudicationFormCard({ processId }: { processId: string }) {
  const utils = trpc.useUtils();
  const query = trpc.procurementProcess.adjudicationForm.useQuery({ processId }, { enabled: !!processId, retry: false });
  const record = trpc.procurementProcess.recordAdjudicationForm.useMutation();
  const [choice, setChoice] = useState<Form | "">("");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const data = query.data;
  if (!data) return null;
  const sel = data.selection;
  const selected: Form | "" = choice || (sel.form ?? "");
  const confirm = async () => {
    if (!selected) return;
    setNotice(null);
    try {
      const r = await record.mutateAsync({ processId, form: selected, expectedValueHash: sel.valueHash });
      setChoice("");
      setNotice({ kind: "ok", text: r.recorded ? `Forma de adjudicação registrada: ${LABEL[selected]}. ETP, TR e Edital passam a usar esta decisão.` : "Sem alteração: esta já é a forma registrada." });
    } catch (e) {
      setNotice({ kind: "error", text: domainErrorMessage(e instanceof Error ? e.message : String(e), "Não foi possível registrar a forma de adjudicação.") });
    } finally {
      await Promise.allSettled([
        utils.procurementProcess.adjudicationForm.invalidate({ processId }),
        utils.procurementProcess.itemsParticipation.invalidate({ processId }),
        utils.procurementProcess.editalTemplatePreparation.invalidate(),
        utils.procurementProcess.editalTemplatePreflight.invalidate(),
        utils.procurementProcess.boundTemplateComposition.invalidate(),
        utils.procurementProcess.editalTemplateReviewState.invalidate({ processId }),
      ]);
    }
  };
  return (
    <section className="space-y-2 rounded-xl border border-border bg-card p-4" aria-label="Forma de adjudicação" data-card="adjudicacao">
      <h2 className="font-medium text-foreground">Forma de adjudicação</h2>
      <p className="text-sm text-muted-foreground">Decisão do processo, registrada uma vez e usada pelo ETP, TR e Edital. A estrutura dos itens só sugere; não decide.</p>
      <p className="text-sm" data-testid="adjudication-state">
        {sel.conflict ? <span className="text-destructive">Registros divergentes — confirme novamente.</span>
          : sel.form ? <>Registrada: <strong>{LABEL[sel.form as Form]}</strong>{sel.updatedAt ? ` em ${new Date(sel.updatedAt).toLocaleString("pt-BR")}` : ""}.</>
            : <span className="text-amber-700 dark:text-amber-300">Pendente: ainda não confirmada. O Edital mantém a lacuna e não é emitido sem esta decisão.</span>}
      </p>
      <p className="text-xs text-muted-foreground" data-testid="adjudication-suggestion">
        Sugestão pela estrutura atual dos itens: {data.suggestion.form ? <strong>{LABEL[data.suggestion.form]}</strong> : "nenhuma"} ({data.suggestion.reason}).
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-sm"><span className="mb-1">Forma de adjudicação</span>
          <select className="rounded-lg border border-input bg-background px-3 py-2 text-sm" value={selected} disabled={record.isPending} onChange={(e) => setChoice(e.target.value as Form)}>
            <option value="">Selecione…</option>{FORMS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select></label>
        <button type="button" disabled={!selected || record.isPending || (selected === sel.form && !sel.conflict)} onClick={confirm}
          className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">
          {record.isPending ? "Registrando…" : "Registrar forma de adjudicação"}
        </button>
      </div>
      {notice && <p role={notice.kind === "ok" ? "status" : "alert"} className={`text-sm ${notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>{notice.text}</p>}
    </section>
  );
}
