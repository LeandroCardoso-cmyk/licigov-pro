/**
 * ADMIN-2 — propostas comerciais do fornecedor ao cliente, com VALOR EXPLÍCITO (digitado em reais; o servidor converte
 * para centavos inteiros). Edição só em rascunho (CAS); enviar/aceitar/recusar/retirar são transições auditadas.
 */
import { useState } from "react";
import { toast } from "sonner";
import { FileSignature, Plus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatCalendarDate, newIdempotencyKey } from "@/components/control-center/ControlCenterPage";
import { PROPOSAL_STATE_TONES, centsToReaisInput, formatCents } from "@/components/control-center/commercialUi";

type BillingPeriod = "monthly" | "annual" | "one_time";
type ProposalStatus = "draft" | "sent" | "accepted" | "rejected" | "withdrawn";
interface Form { title: string; scope: string; amountReais: string; billingPeriod: BillingPeriod; termMonths: string; validUntil: string }
const EMPTY: Form = { title: "", scope: "", amountReais: "", billingPeriod: "monthly", termMonths: "12", validUntil: "" };
const ACTIONS: Record<string, Array<{ to: ProposalStatus; label: string; needsReason?: boolean; variant?: "outline" | "default" | "destructive" }>> = {
  draft: [{ to: "sent", label: "Marcar como enviada", variant: "default" }, { to: "withdrawn", label: "Retirar", needsReason: true, variant: "outline" }],
  sent: [
    { to: "accepted", label: "Registrar aceite", variant: "default" },
    { to: "rejected", label: "Registrar recusa", needsReason: true, variant: "outline" },
    { to: "withdrawn", label: "Retirar", needsReason: true, variant: "outline" },
  ],
};

export function ClientProposalsCard({ clientId }: { clientId: number }) {
  const utils = trpc.useUtils();
  const catalog = trpc.controlCenter.commercialCatalog.useQuery(undefined, { staleTime: Infinity });
  const list = trpc.controlCenter.proposals.list.useQuery({ clientId }, { retry: false });
  const [dialog, setDialog] = useState<{ mode: "create"; key: string } | { mode: "edit"; id: number; rowVersion: number } | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [pending, setPending] = useState<{ id: number; to: ProposalStatus; rowVersion: number; label: string } | null>(null);
  const [reason, setReason] = useState("");

  const refresh = () => {
    void utils.controlCenter.proposals.list.invalidate({ clientId });
    void utils.controlCenter.contracts.list.invalidate({ clientId });
  };
  const onError = (e: { message: string }) => { toast.error(e.message); refresh(); };
  const create = trpc.controlCenter.proposals.create.useMutation({ onSuccess: (r) => { toast.success(r.replayed ? "Proposta já registrada." : `Proposta nº ${r.proposal.sequenceNo} criada.`); setDialog(null); refresh(); }, onError });
  const update = trpc.controlCenter.proposals.update.useMutation({ onSuccess: () => { toast.success("Proposta atualizada."); setDialog(null); refresh(); }, onError });
  const transition = trpc.controlCenter.proposals.transition.useMutation({ onSuccess: () => { toast.success("Situação da proposta registrada."); setPending(null); setReason(""); refresh(); }, onError });

  const stateLabel = (s: string) => (catalog.data?.proposalStateLabels as Record<string, string> | undefined)?.[s] ?? s;
  const periodLabel = (p: string) => catalog.data?.billingPeriods.find((b) => b.code === p)?.label ?? p;

  const submit = () => {
    const payload = {
      title: form.title.trim(), scope: form.scope.trim() || null, amountReais: form.amountReais, billingPeriod: form.billingPeriod,
      termMonths: form.termMonths ? Number(form.termMonths) : null, validUntil: form.validUntil || null,
    };
    if (dialog?.mode === "create") create.mutate({ ...payload, clientId, idempotencyKey: dialog.key });
    else if (dialog?.mode === "edit") update.mutate({ ...payload, id: dialog.id, expectedRowVersion: dialog.rowVersion });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><FileSignature className="h-4 w-4" /> Propostas comerciais</CardTitle>
          <CardDescription>Valor explícito e periodicidade. Proposta enviada não é editada: retire-a e crie outra.</CardDescription>
        </div>
        <Button size="sm" onClick={() => { setForm(EMPTY); setDialog({ mode: "create", key: newIdempotencyKey("cpr") }); }}>
          <Plus className="mr-1 h-4 w-4" /> Nova proposta
        </Button>
      </CardHeader>
      <CardContent className="grid gap-3">
        {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
        {list.data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma proposta registrada.</p>}
        {(list.data ?? []).map((p) => (
          <div key={p.id} className="rounded-md border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-foreground">Nº {p.sequenceNo} — {p.title}</p>
              <StatusBadge label={stateLabel(p.displayState)} tone={PROPOSAL_STATE_TONES[p.displayState] ?? "neutral"} />
            </div>
            <p className="mt-1 text-foreground">
              <span className="font-semibold">{formatCents(p.amountCents)}</span> · {periodLabel(p.billingPeriod)}
              {p.termMonths ? ` · ${p.termMonths} meses` : ""}{p.validUntil ? ` · válida até ${formatCalendarDate(p.validUntil)}` : ""}
            </p>
            {p.scope && <p className="mt-1 line-clamp-3 whitespace-pre-line text-muted-foreground">{p.scope}</p>}
            {p.statusReason && <p className="mt-1 text-xs text-muted-foreground">Justificativa: {p.statusReason}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {p.status === "draft" && (
                <Button size="sm" variant="outline" onClick={() => {
                  setForm({
                    title: p.title, scope: p.scope ?? "", amountReais: centsToReaisInput(p.amountCents), billingPeriod: p.billingPeriod as BillingPeriod,
                    termMonths: p.termMonths ? String(p.termMonths) : "", validUntil: p.validUntil ?? "",
                  });
                  setDialog({ mode: "edit", id: p.id, rowVersion: p.rowVersion });
                }}>Editar</Button>
              )}
              {(ACTIONS[p.status] ?? []).map((a) => (
                <Button key={a.to} size="sm" variant={a.variant ?? "outline"} disabled={transition.isPending}
                  onClick={() => {
                    if (a.needsReason) { setReason(""); setPending({ id: p.id, to: a.to, rowVersion: p.rowVersion, label: a.label }); }
                    else transition.mutate({ id: p.id, to: a.to, expectedRowVersion: p.rowVersion });
                  }}>
                  {a.label}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </CardContent>

      <Dialog open={dialog !== null} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{dialog?.mode === "edit" ? "Editar proposta (rascunho)" : "Nova proposta"}</DialogTitle>
            <DialogDescription>Digite o valor em reais (ex.: 1.500,50). O servidor grava em centavos inteiros.</DialogDescription>
          </DialogHeader>
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <div className="grid gap-1.5">
              <Label htmlFor="cpr-title">Título</Label>
              <Input id="cpr-title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required minLength={3} maxLength={255} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="cpr-amount">Valor (R$)</Label>
                <Input id="cpr-amount" inputMode="decimal" placeholder="0,00" value={form.amountReais} onChange={(e) => setForm((f) => ({ ...f, amountReais: e.target.value }))} required />
              </div>
              <div className="grid gap-1.5">
                <Label>Periodicidade</Label>
                <Select value={form.billingPeriod} onValueChange={(v) => setForm((f) => ({ ...f, billingPeriod: v as BillingPeriod }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(catalog.data?.billingPeriods ?? []).map((b) => <SelectItem key={b.code} value={b.code}>{b.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cpr-term">Vigência proposta (meses)</Label>
                <Input id="cpr-term" type="number" min={1} max={120} value={form.termMonths} onChange={(e) => setForm((f) => ({ ...f, termMonths: e.target.value }))} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cpr-valid">Válida até</Label>
                <Input id="cpr-valid" type="date" value={form.validUntil} onChange={(e) => setForm((f) => ({ ...f, validUntil: e.target.value }))} />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cpr-scope">Escopo (opcional)</Label>
              <Textarea id="cpr-scope" rows={3} value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancelar</Button>
              <Button type="submit" disabled={create.isPending || update.isPending || form.title.trim().length < 3 || !form.amountReais.trim()}>
                {dialog?.mode === "edit" ? "Salvar alterações" : "Criar proposta"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={pending !== null} onOpenChange={(o) => { if (!o) setPending(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{pending?.label}</DialogTitle>
            <DialogDescription>Informe a justificativa (fica registrada no histórico da proposta).</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Justificativa" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>Cancelar</Button>
            <Button disabled={reason.trim().length < 5 || transition.isPending}
              onClick={() => pending && transition.mutate({ id: pending.id, to: pending.to, reason: reason.trim(), expectedRowVersion: pending.rowVersion })}>
              {pending?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
