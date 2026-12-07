/**
 * ADMIN-3 — painel financeiro de UM contrato comercial: empenhos (original, reforços, anulações e saldo), notas fiscais por
 * competência (emitidas FORA do sistema: bruto, retenções, líquido calculado pelo servidor) e recebimentos. Nada é editado
 * nem apagado: anulação, cancelamento e estorno são lançamentos justificados. Cada intenção = uma chave de idempotência.
 */
import { useState } from "react";
import { Link, useParams } from "wouter";
import { toast } from "sonner";
import { ArrowLeft, Plus, Wallet } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { StatusTone } from "@/components/ui/statusStyles";
import {
  ControlCenterPage, ErrorBlock, LoadingBlock, formatCalendarDate, newIdempotencyKey,
} from "@/components/control-center/ControlCenterPage";
import { CONTRACT_STATE_TONES, DownloadButton, GovernedFileButton, formatCents, todayInSaoPaulo } from "@/components/control-center/commercialUi";

type FileEntity = "commercial_commitment" | "commercial_invoice" | "commercial_receipt";
const PAYMENT_TONES: Record<string, StatusTone> = { cancelled: "neutral", open: "info", overdue: "danger", partially_paid: "warning", paid: "success" };
const WITHHOLDING_INPUTS = [
  ["issReais", "ISS retido"], ["irrfReais", "IRRF retido"], ["inssReais", "INSS retido"], ["csrfReais", "PIS/COFINS/CSLL"], ["otherWithholdingReais", "Outras retenções"],
] as const;
type WithholdingKey = (typeof WITHHOLDING_INPUTS)[number][0];

type DialogState =
  | { kind: "commitment"; key: string; number: string; issuedOn: string; amount: string; notes: string }
  | { kind: "adjust"; key: string; commitmentId: number; number: string; adjust: "reinforcement" | "annulment"; amount: string; occurredOn: string; reason: string }
  | { kind: "invoice"; key: string; commitmentId: string; competence: string; number: string; issuedOn: string; dueOn: string; gross: string } & Record<WithholdingKey, string>
  | { kind: "receipt"; key: string; invoiceId: number; label: string; receivedOn: string; amount: string; reference: string }
  | { kind: "cancelInvoice"; id: number; rowVersion: number; label: string; reason: string }
  | { kind: "reverseReceipt"; id: number; label: string; reason: string };

function FileList({ files, onDownload }: { files: Array<{ id: number; fileName: string }>; onDownload: (id: number) => Promise<{ url: string }> }) {
  if (files.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      {files.map((f) => <DownloadButton key={f.id} label={f.fileName} onRequest={() => onDownload(f.id)} />)}
    </div>
  );
}

export default function ControlCenterFinanceContract() {
  const params = useParams<{ id: string }>();
  const contractId = Number(params.id);
  const utils = trpc.useUtils();
  const catalog = trpc.controlCenter.finance.catalog.useQuery(undefined, { staleTime: Infinity, retry: false });
  const data = trpc.controlCenter.finance.contracts.get.useQuery({ contractId }, { enabled: Number.isInteger(contractId) && contractId > 0, retry: false });
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const today = todayInSaoPaulo();

  const refresh = () => { void utils.controlCenter.finance.contracts.get.invalidate({ contractId }); void utils.controlCenter.finance.contracts.list.invalidate(); };
  const done = (msg: string) => (r?: object) => { toast.success(r && "replayed" in r && r.replayed ? "Registro já existente (repetição ignorada)." : msg); setDialog(null); refresh(); };
  const onError = (e: { message: string }) => { toast.error(e.message); refresh(); };
  const createCommitment = trpc.controlCenter.finance.commitments.create.useMutation({ onSuccess: done("Empenho registrado."), onError });
  const adjust = trpc.controlCenter.finance.commitments.adjust.useMutation({ onSuccess: done("Lançamento registrado."), onError });
  const createInvoice = trpc.controlCenter.finance.invoices.create.useMutation({
    onSuccess: (r) => {
      done("Nota fiscal registrada.")(r);
      // ADMIN-6 — o número já pertenceu a uma nota cancelada: permitido (correção), mas fica visível e auditado.
      if ("reusedCancelledInvoiceId" in r && r.reusedCancelledInvoiceId) toast.warning("Atenção: este número de nota já foi usado em um registro cancelado. O reuso ficou registrado na auditoria.");
    },
    onError,
  });
  const cancelInvoice = trpc.controlCenter.finance.invoices.cancel.useMutation({ onSuccess: done("Nota cancelada."), onError });
  const createReceipt = trpc.controlCenter.finance.receipts.create.useMutation({ onSuccess: done("Recebimento registrado."), onError });
  const reverseReceipt = trpc.controlCenter.finance.receipts.reverse.useMutation({ onSuccess: done("Recebimento estornado."), onError });
  const upload = trpc.controlCenter.files.upload.useMutation({ onSuccess: (r) => { toast.success(r.replayed ? "Arquivo já anexado." : "Arquivo anexado."); refresh(); }, onError });
  const download = trpc.controlCenter.files.downloadUrl.useMutation();
  const pending = createCommitment.isPending || adjust.isPending || createInvoice.isPending || cancelInvoice.isPending || createReceipt.isPending || reverseReceipt.isPending;

  const attach = (entityType: FileEntity, entityId: number) => (
    <GovernedFileButton label="Anexar" disabled={upload.isPending}
      onSelected={(file) => upload.mutate({ entityType, entityId, ...file, idempotencyKey: newIdempotencyKey("cfu") })} />
  );
  const dl = (id: number) => download.mutateAsync({ id });
  const movementLabel = (k: string) => (catalog.data?.movementLabels as Record<string, string> | undefined)?.[k] ?? k;
  const paymentLabel = (k: string) => (catalog.data?.paymentStateLabels as Record<string, string> | undefined)?.[k] ?? k;
  const stateLabel = (k: string) => (catalog.data?.contractStateLabels as Record<string, string> | undefined)?.[k] ?? k;

  if (data.isLoading) return <ControlCenterPage title="Financeiro do contrato" icon={Wallet}><LoadingBlock /></ControlCenterPage>;
  if (data.error || !data.data) return <ControlCenterPage title="Financeiro do contrato" icon={Wallet}><ErrorBlock message={data.error?.message} /></ControlCenterPage>;
  const { contract, totals, commitments, invoices } = data.data;
  const canCommit = contract.status === "active";
  const canInvoice = contract.status !== "draft" && commitments.length > 0;

  const submit = () => {
    if (!dialog) return;
    switch (dialog.kind) {
      case "commitment":
        createCommitment.mutate({ contractId, commitmentNumber: dialog.number.trim(), issuedOn: dialog.issuedOn, originalReais: dialog.amount, notes: dialog.notes.trim() || null, idempotencyKey: dialog.key });
        break;
      case "adjust":
        adjust.mutate({ commitmentId: dialog.commitmentId, kind: dialog.adjust, amountReais: dialog.amount, occurredOn: dialog.occurredOn, reason: dialog.reason.trim() || null, idempotencyKey: dialog.key });
        break;
      case "invoice":
        createInvoice.mutate({
          commitmentId: Number(dialog.commitmentId), competence: dialog.competence, invoiceNumber: dialog.number.trim(), issuedOn: dialog.issuedOn,
          dueOn: dialog.dueOn || null, grossReais: dialog.gross, issReais: dialog.issReais, irrfReais: dialog.irrfReais, inssReais: dialog.inssReais,
          csrfReais: dialog.csrfReais, otherWithholdingReais: dialog.otherWithholdingReais, idempotencyKey: dialog.key,
        });
        break;
      case "receipt":
        createReceipt.mutate({ invoiceId: dialog.invoiceId, receivedOn: dialog.receivedOn, amountReais: dialog.amount, reference: dialog.reference.trim() || null, idempotencyKey: dialog.key });
        break;
      case "cancelInvoice":
        cancelInvoice.mutate({ id: dialog.id, reason: dialog.reason.trim(), expectedRowVersion: dialog.rowVersion });
        break;
      case "reverseReceipt":
        reverseReceipt.mutate({ id: dialog.id, reason: dialog.reason.trim() });
        break;
    }
  };
  const set = (patch: Record<string, string>) => setDialog((d) => (d ? ({ ...d, ...patch } as DialogState) : d));
  const field = (key: string, label: string, value: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div key={key} className="grid gap-1.5">
      <Label htmlFor={`fin-${key}`}>{label}</Label>
      <Input id={`fin-${key}`} value={value} onChange={(e) => set({ [key]: e.target.value })} {...props} />
    </div>
  );

  return (
    <ControlCenterPage
      title={`Financeiro — contrato ${contract.contractNumber}`}
      description={`${contract.clientName ?? "Cliente"} · vigência ${formatCalendarDate(contract.startsOn)} – ${contract.endsOn ? formatCalendarDate(contract.endsOn) : "indeterminada"} · valor global ${formatCents(contract.totalCents)}`}
      icon={Wallet}
      actions={<Button variant="outline" asChild><Link href="/admin/financeiro"><ArrowLeft className="mr-2 h-4 w-4" /> Carteira</Link></Button>}
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge label={stateLabel(contract.displayState)} tone={CONTRACT_STATE_TONES[contract.displayState] ?? "neutral"} />
        <span className="text-xs text-muted-foreground">Registro do que aconteceu fora do sistema — o LiciGov não emite nota, não calcula tributo e não cobra.</span>
      </div>
      <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {([
          ["Empenhado", totals.committedCents], ["Saldo de empenho", totals.availableCents], ["Faturado (bruto)", totals.billedGrossCents],
          ["Recebido", totals.receivedCents], ["A receber", totals.outstandingCents], ["Vencido", totals.overdueCents],
        ] as const).map(([label, v]) => (
          <Card key={label}><CardContent className="p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className={`text-lg font-semibold ${label === "Vencido" && v > 0 ? "text-destructive" : "text-foreground"}`}>{formatCents(v)}</p>
          </CardContent></Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Empenhos</CardTitle>
              <CardDescription>{canCommit ? "Original, reforços e anulações; o saldo desconta o faturado." : "Novos empenhos só em contrato vigente."}</CardDescription>
            </div>
            <Button size="sm" disabled={!canCommit} onClick={() => setDialog({ kind: "commitment", key: newIdempotencyKey("ccm"), number: "", issuedOn: today, amount: "", notes: "" })}>
              <Plus className="mr-1 h-4 w-4" /> Empenho
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {commitments.length === 0 && <p className="text-sm text-muted-foreground">Nenhum empenho registrado.</p>}
            {commitments.map((c) => (
              <div key={c.id} className="rounded-md border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-foreground">Empenho {c.commitmentNumber} · {formatCalendarDate(c.issuedOn)}</p>
                  <p className="text-xs">Saldo <span className="font-semibold">{formatCents(c.balance.availableCents)}</span> de {formatCents(c.balance.committedCents)}</p>
                </div>
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {c.movements.map((m) => (
                    <li key={m.id}>{formatCalendarDate(m.occurredOn)} · {movementLabel(m.kind)} · {m.kind === "annulment" ? "−" : "+"}{formatCents(m.amountCents)}{m.reason ? ` — ${m.reason}` : ""}</li>
                  ))}
                  <li>Faturado contra o empenho: {formatCents(c.balance.billedCents)}</li>
                </ul>
                <FileList files={c.files} onDownload={dl} />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "adjust", key: newIdempotencyKey("cmv"), commitmentId: c.id, number: c.commitmentNumber, adjust: "reinforcement", amount: "", occurredOn: today, reason: "" })}>Reforço</Button>
                  <Button size="sm" variant="outline" disabled={c.balance.availableCents <= 0} onClick={() => setDialog({ kind: "adjust", key: newIdempotencyKey("cmv"), commitmentId: c.id, number: c.commitmentNumber, adjust: "annulment", amount: "", occurredOn: today, reason: "" })}>Anulação</Button>
                  {attach("commercial_commitment", c.id)}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Faturamento por competência</CardTitle>
              <CardDescription>Uma nota ativa por competência. Para corrigir, cancele com justificativa e registre outra.</CardDescription>
            </div>
            <Button size="sm" disabled={!canInvoice} onClick={() => setDialog({
              kind: "invoice", key: newIdempotencyKey("cin"), commitmentId: String(commitments.find((c) => c.balance.availableCents > 0)?.id ?? commitments[0]?.id ?? ""),
              competence: today.slice(0, 7), number: "", issuedOn: today, dueOn: "", gross: contract.monthlyCents ? (contract.monthlyCents / 100).toFixed(2).replace(".", ",") : "",
              issReais: "", irrfReais: "", inssReais: "", csrfReais: "", otherWithholdingReais: "",
            })}>
              <Plus className="mr-1 h-4 w-4" /> Nota fiscal
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {invoices.length === 0 && <p className="text-sm text-muted-foreground">{canInvoice ? "Nenhuma nota registrada." : "Registre um empenho antes de faturar."}</p>}
            {invoices.map((i) => (
              <div key={i.id} className={`rounded-md border border-border p-3 text-sm ${i.status === "cancelled" ? "opacity-60" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-foreground">Competência {i.competence.slice(5)}/{i.competence.slice(0, 4)} · NF {i.invoiceNumber}</p>
                  <StatusBadge label={paymentLabel(i.paymentState)} tone={PAYMENT_TONES[i.paymentState] ?? "neutral"} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Emitida em {formatCalendarDate(i.issuedOn)}{i.dueOn ? ` · vence em ${formatCalendarDate(i.dueOn)}` : ""} · bruto {formatCents(i.grossCents)} ·
                  retenções {formatCents(i.grossCents - i.netCents)} · <span className="font-semibold text-foreground">líquido {formatCents(i.netCents)}</span>
                </p>
                {i.status === "issued" && <p className="text-xs">Recebido {formatCents(i.receivedCents)} · a receber {formatCents(i.outstandingCents)}</p>}
                {i.statusReason && <p className="text-xs text-muted-foreground">Cancelada: {i.statusReason}</p>}
                {i.receipts.length > 0 && (
                  <ul className="mt-2 space-y-1 border-l-2 border-emerald-500/40 pl-2 text-xs">
                    {i.receipts.map((r) => (
                      <li key={r.id} className={r.status === "reversed" ? "text-muted-foreground line-through" : ""}>
                        {formatCalendarDate(r.receivedOn)} · {formatCents(r.amountCents)}{r.reference ? ` · ${r.reference}` : ""}
                        {r.status === "reversed" && <span className="no-underline"> (estornado: {r.statusReason})</span>}
                        <span className="ml-1 inline-flex flex-wrap items-center gap-1 no-underline">
                          <FileList files={r.files} onDownload={dl} />
                          {r.status === "confirmed" && (
                            <>
                              {attach("commercial_receipt", r.id)}
                              <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "reverseReceipt", id: r.id, label: `${formatCents(r.amountCents)} em ${formatCalendarDate(r.receivedOn)}`, reason: "" })}>Estornar</Button>
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <FileList files={i.files} onDownload={dl} />
                <div className="mt-2 flex flex-wrap gap-2">
                  {i.status === "issued" && i.outstandingCents > 0 && (
                    <Button size="sm" onClick={() => setDialog({ kind: "receipt", key: newIdempotencyKey("crc"), invoiceId: i.id, label: `NF ${i.invoiceNumber}`, receivedOn: today, amount: (i.outstandingCents / 100).toFixed(2).replace(".", ","), reference: "" })}>
                      Registrar recebimento
                    </Button>
                  )}
                  {attach("commercial_invoice", i.id)}
                  {i.status === "issued" && (
                    <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "cancelInvoice", id: i.id, rowVersion: i.rowVersion, label: `NF ${i.invoiceNumber}`, reason: "" })}>Cancelar nota</Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-lg">
          {dialog && (
            <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <DialogHeader>
                <DialogTitle>
                  {dialog.kind === "commitment" && "Registrar empenho"}
                  {dialog.kind === "adjust" && `${dialog.adjust === "annulment" ? "Anulação" : "Reforço"} — empenho ${dialog.number}`}
                  {dialog.kind === "invoice" && "Registrar nota fiscal"}
                  {dialog.kind === "receipt" && `Recebimento — ${dialog.label}`}
                  {dialog.kind === "cancelInvoice" && `Cancelar ${dialog.label}`}
                  {dialog.kind === "reverseReceipt" && `Estornar recebimento de ${dialog.label}`}
                </DialogTitle>
                <DialogDescription>Valores em reais (ex.: 1.500,50); o servidor grava em centavos inteiros e valida saldos.</DialogDescription>
              </DialogHeader>
              {dialog.kind === "commitment" && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {field("number", "Número do empenho", dialog.number, { required: true, maxLength: 64 })}
                    {field("issuedOn", "Data de emissão", dialog.issuedOn, { type: "date", max: today, required: true })}
                  </div>
                  {field("amount", "Valor empenhado (R$)", dialog.amount, { inputMode: "decimal", required: true, placeholder: "0,00" })}
                  {field("notes", "Observação (opcional)", dialog.notes, { maxLength: 500 })}
                </>
              )}
              {dialog.kind === "adjust" && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {field("amount", "Valor (R$)", dialog.amount, { inputMode: "decimal", required: true, placeholder: "0,00" })}
                    {field("occurredOn", "Data", dialog.occurredOn, { type: "date", max: today, required: true })}
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="fin-reason">{dialog.adjust === "annulment" ? "Justificativa (obrigatória)" : "Observação (opcional)"}</Label>
                    <Textarea id="fin-reason" rows={2} value={dialog.reason} onChange={(e) => set({ reason: e.target.value })} required={dialog.adjust === "annulment"} minLength={dialog.adjust === "annulment" ? 5 : undefined} />
                  </div>
                </>
              )}
              {dialog.kind === "invoice" && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label>Empenho</Label>
                      <Select value={dialog.commitmentId} onValueChange={(v) => set({ commitmentId: v })}>
                        <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                        <SelectContent>{commitments.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.commitmentNumber} — saldo {formatCents(c.balance.availableCents)}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    {field("competence", "Competência", dialog.competence, { type: "month", max: today.slice(0, 7), required: true })}
                    {field("number", "Número da nota", dialog.number, { required: true, maxLength: 64 })}
                    {field("issuedOn", "Emissão", dialog.issuedOn, { type: "date", max: today, required: true })}
                    {field("dueOn", "Vencimento (opcional)", dialog.dueOn, { type: "date", min: dialog.issuedOn })}
                    {field("gross", "Valor bruto (R$)", dialog.gross, { inputMode: "decimal", required: true, placeholder: "0,00" })}
                  </div>
                  <p className="text-xs text-muted-foreground">Retenções informadas na nota (deixe em branco o que não houver). O líquido é calculado pelo servidor.</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {WITHHOLDING_INPUTS.map(([k, label]) => field(k, label, dialog[k], { inputMode: "decimal", placeholder: "0,00" }))}
                  </div>
                </>
              )}
              {dialog.kind === "receipt" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {field("amount", "Valor recebido (R$)", dialog.amount, { inputMode: "decimal", required: true })}
                  {field("receivedOn", "Data do crédito", dialog.receivedOn, { type: "date", max: today, required: true })}
                  <div className="sm:col-span-2">{field("reference", "Referência (ordem bancária, opcional)", dialog.reference, { maxLength: 100 })}</div>
                </div>
              )}
              {(dialog.kind === "cancelInvoice" || dialog.kind === "reverseReceipt") && (
                <div className="grid gap-1.5">
                  <Label htmlFor="fin-reason">Justificativa (fica no histórico)</Label>
                  <Textarea id="fin-reason" rows={3} value={dialog.reason} onChange={(e) => set({ reason: e.target.value })} required minLength={5} />
                </div>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialog(null)}>Voltar</Button>
                <Button type="submit" disabled={pending}>
                  {dialog.kind === "cancelInvoice" ? "Cancelar nota" : dialog.kind === "reverseReceipt" ? "Estornar" : "Registrar"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </ControlCenterPage>
  );
}
