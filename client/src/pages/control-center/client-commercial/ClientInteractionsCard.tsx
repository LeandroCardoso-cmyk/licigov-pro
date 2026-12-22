/**
 * ADMIN-2 — relacionamento (CRM) com o cliente: registro APPEND-ONLY de interações e próximo passo. Correção = nova
 * interação (nada é editado nem apagado). Uma intenção do operador = uma chave de idempotência (duplo clique ⇒ replay).
 */
import { useState } from "react";
import { toast } from "sonner";
import { MessagesSquare } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCalendarDate, newIdempotencyKey } from "@/components/control-center/ControlCenterPage";
import { todayInSaoPaulo } from "@/components/control-center/commercialUi";

type Kind = "call" | "meeting" | "visit" | "email" | "message" | "note";

export function ClientInteractionsCard({ clientId }: { clientId: number }) {
  const utils = trpc.useUtils();
  const catalog = trpc.controlCenter.commercialCatalog.useQuery(undefined, { staleTime: Infinity });
  const list = trpc.controlCenter.interactions.list.useQuery({ clientId }, { retry: false });
  const empty = () => ({ kind: "call" as Kind, occurredOn: todayInSaoPaulo(), summary: "", nextStep: "", nextStepOn: "", key: newIdempotencyKey("cci") });
  const [form, setForm] = useState(empty);
  const create = trpc.controlCenter.interactions.create.useMutation({
    onSuccess: (r) => {
      toast.success(r.replayed ? "Interação já registrada." : "Interação registrada.");
      setForm(empty());
      void utils.controlCenter.interactions.list.invalidate({ clientId });
    },
    onError: (e) => toast.error(e.message),
  });
  const kindLabel = (k: string) => catalog.data?.interactionKinds.find((x) => x.code === k)?.label ?? k;
  const today = todayInSaoPaulo();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessagesSquare className="h-4 w-4" /> Relacionamento</CardTitle>
        <CardDescription>Histórico de contatos e próximos passos. Registros não são editados: para corrigir, registre outra interação.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form
          className="grid gap-3 rounded-md border border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate({
              clientId, kind: form.kind, occurredOn: form.occurredOn, summary: form.summary.trim(),
              nextStep: form.nextStep.trim() || null, nextStepOn: form.nextStepOn || null, idempotencyKey: form.key,
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>Tipo</Label>
              <Select value={form.kind} onValueChange={(v) => setForm((f) => ({ ...f, kind: v as Kind }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(catalog.data?.interactionKinds ?? []).map((k) => <SelectItem key={k.code} value={k.code}>{k.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cci-date">Data</Label>
              <Input id="cci-date" type="date" max={today} value={form.occurredOn} onChange={(e) => setForm((f) => ({ ...f, occurredOn: e.target.value }))} required />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cci-summary">O que foi tratado</Label>
            <Textarea id="cci-summary" rows={2} value={form.summary} onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))} required minLength={3} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="cci-next">Próximo passo (opcional)</Label>
              <Input id="cci-next" value={form.nextStep} onChange={(e) => setForm((f) => ({ ...f, nextStep: e.target.value }))} maxLength={500} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cci-next-on">Até</Label>
              <Input id="cci-next-on" type="date" min={form.occurredOn} value={form.nextStepOn} onChange={(e) => setForm((f) => ({ ...f, nextStepOn: e.target.value }))} />
            </div>
          </div>
          <div><Button type="submit" size="sm" disabled={create.isPending || form.summary.trim().length < 3}>Registrar interação</Button></div>
        </form>

        {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
        {list.data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma interação registrada.</p>}
        <ol className="space-y-3">
          {(list.data ?? []).map((i) => (
            <li key={i.id} className="border-l-2 border-emerald-500/40 pl-3 text-sm">
              <p className="text-xs text-muted-foreground">{formatCalendarDate(i.occurredOn)} · {kindLabel(i.kind)}</p>
              <p className="whitespace-pre-line text-foreground">{i.summary}</p>
              {i.nextStep && (
                <p className={`text-xs ${i.nextStepOn && i.nextStepOn < today ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                  Próximo passo: {i.nextStep}{i.nextStepOn ? ` — até ${formatCalendarDate(i.nextStepOn)}` : ""}
                </p>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
