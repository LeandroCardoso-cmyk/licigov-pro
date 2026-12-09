/**
 * ADMIN-2 — propostas comerciais do fornecedor ao cliente, com VALOR EXPLÍCITO (digitado em reais; o servidor converte
 * para centavos inteiros). Edição só em rascunho (CAS); enviar/aceitar/recusar/retirar são transições auditadas.
 * ADMIN-UX-02 — módulos ofertados do catálogo canônico (UX-09), valor global ao vivo pela regra compartilhada (UX-10),
 * PDF somente leitura pelo motor documental (UX-11) e valores no padrão "1.500,50" (UX-13).
 */
import { useState } from "react";
import { SUPPLIER_CONDITION_KEYS, SUPPLIER_CONDITION_LABELS, SUPPLIER_CONDITION_MAX, type SupplierConditionKey } from "@shared/supplierCompanyProfile";
import { conditionsForProposalForm } from "@/components/control-center/supplierProfileForm";
import { toast } from "sonner";
import { FileDown, FileSignature, Plus } from "lucide-react";
import { proposalGlobalCents, proposalGlobalUnavailableReason } from "@shared/commercialTerms";
import { previewReaisInputCents, COMMERCIAL_AMOUNT_MAX_CENTS } from "@shared/moneyInput";
import { base64ToBlob, triggerBlobDownload } from "@/services/download";
import { Checkbox } from "@/components/ui/checkbox";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatCalendarDate, formatInstant, newIdempotencyKey } from "@/components/control-center/ControlCenterPage";
import { PROPOSAL_STATE_TONES, centsToReaisInput, formatCents, normalizeReaisInput } from "@/components/control-center/commercialUi";

type BillingPeriod = "monthly" | "annual" | "one_time";
type ProposalStatus = "draft" | "sent" | "accepted" | "rejected" | "withdrawn";
type Conditions = Record<SupplierConditionKey, string>;
interface Form {
  title: string; scope: string; modules: string[]; amountReais: string; billingPeriod: BillingPeriod; termMonths: string; validUntil: string;
  /** ADMIN-UX-03 — condições DESTA proposta; `conditionsLegacy` = proposta antiga sem condições (só enviadas se tocadas). */
  conditions: Conditions; conditionsLegacy: boolean; conditionsTouched: boolean;
}
const EMPTY: Form = {
  title: "", scope: "", modules: [], amountReais: "", billingPeriod: "monthly", termMonths: "12", validUntil: "",
  conditions: conditionsForProposalForm(null), conditionsLegacy: false, conditionsTouched: false,
};

/** Preenche só os campos VAZIOS com os padrões do fornecedor — nunca sobrescreve texto específico da proposta. */
export function fillEmptyConditions(current: Conditions, defaults: Partial<Record<SupplierConditionKey, string | null>> | null | undefined): Conditions {
  const out = { ...current };
  for (const k of SUPPLIER_CONDITION_KEYS) if (!out[k].trim() && defaults?.[k]) out[k] = defaults[k] as string;
  return out;
}

/** Valor global da proposta em edição — MESMA regra do servidor (`proposalGlobalCents`). Puro, testado. */
export function draftProposalGlobal(form: Pick<Form, "amountReais" | "billingPeriod" | "termMonths">): { cents: number | null; reason: string | null } {
  const amountCents = previewReaisInputCents(form.amountReais, { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS });
  const termMonths = form.termMonths.trim() === "" ? null : Number(form.termMonths);
  const input = { amountCents, billingPeriod: form.billingPeriod, termMonths: Number.isInteger(termMonths) ? termMonths : null };
  const cents = proposalGlobalCents(input);
  return { cents, reason: cents === null ? proposalGlobalUnavailableReason(input) : null };
}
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
  const moduleCatalog = trpc.controlCenter.licenses.catalog.useQuery(undefined, { staleTime: Infinity });
  const moduleName = (code: string) => moduleCatalog.data?.modules.find((m) => m.code === code)?.name ?? code;
  const list = trpc.controlCenter.proposals.list.useQuery({ clientId }, { retry: false });
  const supplier = trpc.controlCenter.companyProfile.get.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const defaults = supplier.data?.profile?.defaultConditions ?? null;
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
  const pdf = trpc.controlCenter.proposals.pdf.useMutation({
    onSuccess: (r) => { triggerBlobDownload(base64ToBlob(r.base64, r.mimeType), r.fileName); toast.success("PDF gerado (rascunho para conferência)."); },
    onError: (e) => toast.error(e.message),
  });
  const draftGlobal = draftProposalGlobal(form);

  const stateLabel = (s: string) => (catalog.data?.proposalStateLabels as Record<string, string> | undefined)?.[s] ?? s;
  const periodLabel = (p: string) => catalog.data?.billingPeriods.find((b) => b.code === p)?.label ?? p;

  const submit = () => {
    const payload = {
      title: form.title.trim(), scope: form.scope.trim() || null, modules: form.modules, amountReais: form.amountReais, billingPeriod: form.billingPeriod,
      termMonths: form.termMonths ? Number(form.termMonths) : null, validUntil: form.validUntil || null,
      // Proposta antiga sem condições: só grava se a pessoa preencheu algo (nunca preenche retroativamente sozinha).
      ...(!form.conditionsLegacy || form.conditionsTouched
        ? { conditions: Object.fromEntries(SUPPLIER_CONDITION_KEYS.map((k) => [k, form.conditions[k].trim() || null])) }
        : {}),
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
        {/* ADMIN-UX-03 — só abre depois de o cadastro responder; sem leitura dos padrões, as condições vão só se tocadas
            (o servidor aplica os padrões vigentes) — nunca condições vazias explícitas por corrida de carregamento. */}
        <Button size="sm" disabled={supplier.isLoading} onClick={() => { setForm({ ...EMPTY, conditions: conditionsForProposalForm(defaults), conditionsLegacy: !supplier.isSuccess }); setDialog({ mode: "create", key: newIdempotencyKey("cpr") }); }}>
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
            <p className="mt-0.5 text-xs text-muted-foreground" data-testid={`proposal-${p.id}-global`}>
              Valor global: {p.globalCents !== null
                ? <span className="font-medium text-foreground">{formatCents(p.globalCents)}</span>
                : <span>não calculado{proposalGlobalUnavailableReason(p) ? ` — ${proposalGlobalUnavailableReason(p)}` : ""}</span>}
            </p>
            {p.modules.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1" data-testid={`proposal-${p.id}-modules`}>
                {p.modules.map((m) => <span key={m} className="rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground">{moduleName(m)}</span>)}
              </div>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">Módulos: sem seleção estruturada (ver escopo).</p>
            )}
            {p.scope && <p className="mt-1 line-clamp-3 whitespace-pre-line break-words text-muted-foreground">{p.scope}</p>}
            {p.statusReason && <p className="mt-1 text-xs text-muted-foreground">Justificativa: {p.statusReason}</p>}
            {p.status !== "draft" && (
              <p className="mt-1 text-xs text-muted-foreground" data-testid={`proposal-${p.id}-issuer`}>
                {p.issuerSnapshot
                  ? p.issuerSnapshot.registered
                    ? `Dados da empresa congelados no envio (${formatInstant(p.issuerSnapshot.capturedAt)}).`
                    : "Enviada sem dados da empresa cadastrados."
                  : "Sem dados da empresa registrados nesta proposta (anterior ao cadastro)."}
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {p.status === "draft" && (
                <Button size="sm" variant="outline" onClick={() => {
                  setForm({
                    title: p.title, scope: p.scope ?? "", amountReais: centsToReaisInput(p.amountCents), billingPeriod: p.billingPeriod as BillingPeriod,
                    termMonths: p.termMonths ? String(p.termMonths) : "", validUntil: p.validUntil ?? "", modules: [...p.modules],
                    conditions: conditionsForProposalForm(p.conditions), conditionsLegacy: p.conditions === null, conditionsTouched: false,
                  });
                  setDialog({ mode: "edit", id: p.id, rowVersion: p.rowVersion });
                }}>Editar</Button>
              )}
              <Button size="sm" variant="outline" disabled={pdf.isPending} onClick={() => pdf.mutate({ id: p.id })} data-testid={`proposal-${p.id}-pdf`}>
                <FileDown className="mr-1 h-4 w-4" /> PDF
              </Button>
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
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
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
                <Input id="cpr-amount" inputMode="decimal" placeholder="1.500,50" value={form.amountReais}
                  onChange={(e) => setForm((f) => ({ ...f, amountReais: e.target.value }))}
                  onBlur={() => setForm((f) => ({ ...f, amountReais: normalizeReaisInput(f.amountReais, { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS }) }))} required />
              </div>
              <div className="grid gap-1.5">
                <Label>Periodicidade</Label>
                <Select value={form.billingPeriod} onValueChange={(v) => setForm((f) => ({ ...f, billingPeriod: v as BillingPeriod }))}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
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
            <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-testid="cpr-global" aria-live="polite">
              Valor global estimado:{" "}
              {draftGlobal.cents !== null
                ? <span className="font-semibold text-foreground">{formatCents(draftGlobal.cents)}</span>
                : <span className="text-muted-foreground">não calculado — {draftGlobal.reason}</span>}
            </div>
            <fieldset className="grid gap-1.5" data-testid="cpr-modules">
              <legend className="mb-1 text-sm font-medium">Módulos ofertados (opcional)</legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {(moduleCatalog.data?.modules ?? []).map((m) => {
                  const checked = form.modules.includes(m.code);
                  return (
                    <label key={m.code} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => setForm((f) => ({
                          ...f,
                          modules: v === true ? Array.from(new Set([...f.modules, m.code])).sort() : f.modules.filter((x) => x !== m.code),
                        }))}
                        aria-label={m.name}
                      />
                      <span>{m.name}</span>
                    </label>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">Módulo ofertado não é licença: nenhuma licença é concedida, suspensa ou alterada pela proposta.</p>
            </fieldset>
            <div className="grid gap-1.5">
              <Label htmlFor="cpr-scope">Escopo complementar (opcional)</Label>
              <Textarea id="cpr-scope" rows={3} value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))} />
            </div>
            <fieldset className="grid gap-2 rounded-md border border-border p-3" data-testid="cpr-conditions">
              <legend className="px-1 text-sm font-medium">Condições comerciais desta proposta</legend>
              <p className="text-xs text-muted-foreground">
                {form.conditionsLegacy
                  ? dialog?.mode === "create"
                    ? "Condições padrão indisponíveis agora: se nada for preenchido aqui, o servidor aplica as condições padrão vigentes ao criar."
                    : "Proposta anterior às condições estruturadas: nada foi preenchido automaticamente."
                  : dialog?.mode === "create"
                    ? defaults ? "Pré-preenchidas com as condições padrão da empresa — ajuste o que for específico desta proposta." : "Sem condições padrão cadastradas em Dados da empresa."
                    : "Valem só para esta proposta; mudanças nas condições padrão não as alteram."}
              </p>
              {defaults && (
                <Button type="button" size="sm" variant="outline" className="w-fit" data-testid="cpr-conditions-fill"
                  onClick={() => setForm((f) => ({ ...f, conditions: fillEmptyConditions(f.conditions, defaults), conditionsTouched: true }))}>
                  Preencher campos vazios com as condições padrão
                </Button>
              )}
              {SUPPLIER_CONDITION_KEYS.map((k) => (
                <div key={k} className="grid gap-1">
                  <Label htmlFor={`cpr-cond-${k}`} className="text-xs">{SUPPLIER_CONDITION_LABELS[k]}</Label>
                  <Textarea id={`cpr-cond-${k}`} data-testid={`cpr-cond-${k}`} rows={2} maxLength={SUPPLIER_CONDITION_MAX} value={form.conditions[k]}
                    onChange={(e) => setForm((f) => ({ ...f, conditions: { ...f.conditions, [k]: e.target.value }, conditionsTouched: true }))} />
                </div>
              ))}
            </fieldset>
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
