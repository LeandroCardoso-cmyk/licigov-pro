import { useState } from "react";
import { trpc } from "../../lib/trpc";

/**
 * INTEGRATION-FINAL-02 — pedido de parecer AVULSO (sem processo/contrato de origem). A origem é só declarada (texto livre, não verificada);
 * nenhum vínculo é criado e nenhum documento é anexado. O pedido entra na caixa e segue o fluxo governado (procurador designado).
 */
export default function StandaloneOpinionRequest() {
  const utils = trpc.useUtils();
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [origin, setOrigin] = useState("");
  const m = trpc.legalOpinionWorkspace.requestStandalone.useMutation({
    onSuccess: () => { setTitle(""); setQuestion(""); setOrigin(""); void utils.legalOpinionWorkspace.listInbox.invalidate(); void utils.legalOpinionWorkspace.listMyRequests.invalidate(); },
  });
  const ready = title.trim().length >= 3 && question.trim().length >= 10;
  return (
    <details className="rounded-lg border border-border bg-card p-4" data-testid="standalone-opinion-request">
      <summary className="cursor-pointer text-sm font-semibold text-foreground">Solicitar parecer avulso</summary>
      <p className="mt-2 text-xs text-muted-foreground">Para uma consulta jurídica sem processo ou contrato no sistema. A origem informada é apenas declarada; nada é vinculado automaticamente.</p>
      <div className="mt-2 space-y-2">
        <label className="block text-xs text-muted-foreground">Título<input className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></label>
        <label className="block text-xs text-muted-foreground">Questão jurídica<textarea className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={4000} /></label>
        <label className="block text-xs text-muted-foreground">Origem declarada (opcional)<input className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" value={origin} onChange={(e) => setOrigin(e.target.value)} maxLength={500} /></label>
        <button type="button" disabled={!ready || m.isPending} className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:pointer-events-none disabled:text-muted-foreground"
          onClick={() => m.mutate({ title: title.trim(), question: question.trim(), declaredOrigin: origin.trim() || undefined })}>
          Enviar à caixa do Parecer Jurídico
        </button>
        {m.isError && <p className="text-xs text-red-600 dark:text-red-400">{m.error.message}</p>}
        {m.isSuccess && <p className="text-xs text-green-700 dark:text-green-300" role="status">Pedido registrado na caixa.</p>}
      </div>
    </details>
  );
}
