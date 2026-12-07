/**
 * ADMIN-2 — contratos COMERCIAIS do fornecedor com o cliente (licenciamento do LiciGov Pro), separados dos contratos
 * institucionais do órgão. Valores em centavos inteiros (digitados em reais). Rascunho editável (CAS) → ativação
 * (exige assinatura, início e o contrato assinado anexado) → encerramento justificado. Anexo governado (chave do
 * servidor, assinatura de bytes, SHA-256) e download por URL assinada de curta duração.
 */
import { useState } from "react";
import { toast } from "sonner";
import { FileText, Plus } from "lucide-react";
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
import {
  CONTRACT_STATE_TONES, DownloadButton, GovernedFileButton, centsToReaisInput, formatBytes, formatCents,
} from "@/components/control-center/commercialUi";

interface Form { proposalId: string; contractNumber: string; object: string; signedOn: string; startsOn: string; endsOn: string; totalReais: string; monthlyReais: string }
const EMPTY: Form = { proposalId: "", contractNumber: "", object: "", signedOn: "", startsOn: "", endsOn: "", totalReais: "", monthlyReais: "" };

export function ClientContractsCard({ clientId }: { clientId: number }) {
  const utils = trpc.useUtils();
  const catalog = trpc.controlCenter.commercialCatalog.useQuery(undefined, { staleTime: Infinity });
  const list = trpc.controlCenter.contracts.list.useQuery({ clientId }, { retry: false });
  const proposals = trpc.controlCenter.proposals.list.useQuery({ clientId }, { retry: false });
  const [dialog, setDialog] = useState<{ mode: "create"; key: string } | { mode: "edit"; id: number; rowVersion: number } | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [terminate, setTerminate] = useState<{ id: number; rowVersion: number } | null>(null);
  const [reason, setReason] = useState("");

  const refresh = () => { void utils.controlCenter.contracts.list.invalidate({ clientId }); };
  const onError = (e: { message: string }) => { toast.error(e.message); refresh(); };
  const create = trpc.controlCenter.contracts.create.useMutation({ onSuccess: (r) => { toast.success(r.replayed ? "Contrato já registrado." : "Contrato registrado como rascunho."); setDialog(null); refresh(); }, onError });
  const update = trpc.controlCenter.contracts.update.useMutation({ onSuccess: () => { toast.success("Contrato atualizado."); setDialog(null); refresh(); }, onError });
  const activate = trpc.controlCenter.contracts.activate.useMutation({ onSuccess: () => { toast.success("Contrato ativado."); refresh(); }, onError });
  const terminateM = trpc.controlCenter.contracts.terminate.useMutation({ onSuccess: () => { toast.success("Contrato encerrado."); setTerminate(null); setReason(""); refresh(); }, onError });
  const upload = trpc.controlCenter.files.upload.useMutation({ onSuccess: (r) => { toast.success(r.replayed ? "Arquivo já anexado." : "Contrato assinado anexado."); refresh(); }, onError });
  const archive = trpc.controlCenter.files.archive.useMutation({ onSuccess: () => { toast.success("Arquivo arquivado."); refresh(); }, onError });
  const download = trpc.controlCenter.files.downloadUrl.useMutation();

  const stateLabel = (s: string) => (catalog.data?.contractStateLabels as Record<string, string> | undefined)?.[s] ?? s;
  const usedProposalIds = new Set((list.data ?? []).map((c) => c.proposalId).filter((x): x is number => x !== null));
  const acceptedProposals = (proposals.data ?? []).filter((p) => p.status === "accepted" && !usedProposalIds.has(p.id));

  const prefillFromProposal = (proposalId: string) => {
    const p = acceptedProposals.find((x) => String(x.id) === proposalId);
    if (!p) { setForm((f) => ({ ...f, proposalId: "" })); return; }
    const total = p.billingPeriod === "monthly" && p.termMonths ? p.amountCents * p.termMonths : p.amountCents;
    setForm((f) => ({
      ...f, proposalId, object: f.object || p.scope || p.title, totalReais: centsToReaisInput(total),
      monthlyReais: p.billingPeriod === "monthly" ? centsToReaisInput(p.amountCents) : "",
    }));
  };

  const submit = () => {
    const payload = {
      contractNumber: form.contractNumber.trim(), object: form.object.trim(), signedOn: form.signedOn || null, startsOn: form.startsOn || null,
      endsOn: form.endsOn || null, totalReais: form.totalReais, monthlyReais: form.monthlyReais.trim() || null,
    };
    if (dialog?.mode === "create") create.mutate({ ...payload, clientId, proposalId: form.proposalId ? Number(form.proposalId) : null, idempotencyKey: dialog.key });
    else if (dialog?.mode === "edit") update.mutate({ ...payload, id: dialog.id, expectedRowVersion: dialog.rowVersion });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4" /> Contratos comerciais</CardTitle>
          <CardDescription>Contrato do fornecedor com o cliente (não é contrato institucional do órgão). Não altera licenças.</CardDescription>
        </div>
        <Button size="sm" onClick={() => { setForm(EMPTY); setDialog({ mode: "create", key: newIdempotencyKey("cct") }); }}>
          <Plus className="mr-1 h-4 w-4" /> Novo contrato
        </Button>
      </CardHeader>
      <CardContent className="grid gap-3">
        {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
        {list.data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhum contrato comercial registrado.</p>}
        {(list.data ?? []).map((c) => (
          <div key={c.id} className="rounded-md border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-foreground">Contrato {c.contractNumber}{c.proposalId ? ` · proposta #${c.proposalId}` : ""}</p>
              <StatusBadge label={stateLabel(c.displayState)} tone={CONTRACT_STATE_TONES[c.displayState] ?? "neutral"} />
            </div>
            <p className="mt-1 text-foreground">
              Total <span className="font-semibold">{formatCents(c.totalCents)}</span>{c.monthlyCents !== null ? ` · mensal ${formatCents(c.monthlyCents)}` : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              Assinatura {formatCalendarDate(c.signedOn)} · vigência {formatCalendarDate(c.startsOn)} a {c.endsOn ? formatCalendarDate(c.endsOn) : "indeterminado"}
            </p>
            <p className="mt-1 line-clamp-2 whitespace-pre-line text-muted-foreground">{c.object}</p>
            {c.statusReason && <p className="mt-1 text-xs text-muted-foreground">Justificativa: {c.statusReason}</p>}

            <div className="mt-2 space-y-1">
              {c.files.length === 0 && c.status !== "terminated" && <p className="text-xs text-amber-700 dark:text-amber-300">Contrato assinado ainda não anexado.</p>}
              {c.files.map((f) => (
                <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1 text-xs">
                  <span className="truncate text-foreground" title={`SHA-256 ${f.fileSha256}`}>{f.fileName} · {formatBytes(f.fileSize)}</span>
                  <span className="flex items-center gap-1">
                    <DownloadButton onRequest={() => download.mutateAsync({ id: f.id })} />
                    {c.status !== "terminated" && (
                      <Button size="sm" variant="ghost" disabled={archive.isPending}
                        onClick={() => {
                          const r = window.prompt("Justificativa para arquivar este arquivo (mínimo 5 caracteres):");
                          if (r && r.trim().length >= 5) archive.mutate({ id: f.id, reason: r.trim() });
                        }}>Arquivar</Button>
                    )}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-2 flex flex-wrap gap-2">
              {c.status !== "terminated" && (
                <GovernedFileButton label="Anexar contrato assinado" disabled={upload.isPending}
                  onSelected={(file) => upload.mutate({ entityType: "commercial_contract", entityId: c.id, ...file, idempotencyKey: newIdempotencyKey("cfu") })} />
              )}
              {c.status === "draft" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => {
                    setForm({
                      proposalId: c.proposalId ? String(c.proposalId) : "", contractNumber: c.contractNumber, object: c.object, signedOn: c.signedOn ?? "",
                      startsOn: c.startsOn ?? "", endsOn: c.endsOn ?? "", totalReais: centsToReaisInput(c.totalCents), monthlyReais: centsToReaisInput(c.monthlyCents),
                    });
                    setDialog({ mode: "edit", id: c.id, rowVersion: c.rowVersion });
                  }}>Editar</Button>
                  <Button size="sm" disabled={activate.isPending} onClick={() => activate.mutate({ id: c.id, expectedRowVersion: c.rowVersion })}>Ativar</Button>
                </>
              )}
              {c.status !== "terminated" && (
                <Button size="sm" variant="outline" onClick={() => { setReason(""); setTerminate({ id: c.id, rowVersion: c.rowVersion }); }}>Encerrar</Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>

      <Dialog open={dialog !== null} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{dialog?.mode === "edit" ? "Editar contrato (rascunho)" : "Novo contrato comercial"}</DialogTitle>
            <DialogDescription>Valores em reais (ex.: 18.000,00). Datas podem ser completadas depois; a ativação exige assinatura, início e o arquivo assinado.</DialogDescription>
          </DialogHeader>
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            {dialog?.mode === "create" && acceptedProposals.length > 0 && (
              <div className="grid gap-1.5">
                <Label>A partir de proposta aceita (opcional)</Label>
                <Select value={form.proposalId || "none"} onValueChange={(v) => prefillFromProposal(v === "none" ? "" : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sem proposta vinculada</SelectItem>
                    {acceptedProposals.map((p) => <SelectItem key={p.id} value={String(p.id)}>Nº {p.sequenceNo} — {p.title} ({formatCents(p.amountCents)})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="cct-number">Número do contrato</Label>
              <Input id="cct-number" value={form.contractNumber} onChange={(e) => setForm((f) => ({ ...f, contractNumber: e.target.value }))} required maxLength={64} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cct-object">Objeto</Label>
              <Textarea id="cct-object" rows={2} value={form.object} onChange={(e) => setForm((f) => ({ ...f, object: e.target.value }))} required minLength={5} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="cct-total">Valor total (R$)</Label>
                <Input id="cct-total" inputMode="decimal" value={form.totalReais} onChange={(e) => setForm((f) => ({ ...f, totalReais: e.target.value }))} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cct-monthly">Valor mensal (R$, opcional)</Label>
                <Input id="cct-monthly" inputMode="decimal" value={form.monthlyReais} onChange={(e) => setForm((f) => ({ ...f, monthlyReais: e.target.value }))} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cct-signed">Assinatura</Label>
                <Input id="cct-signed" type="date" value={form.signedOn} onChange={(e) => setForm((f) => ({ ...f, signedOn: e.target.value }))} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cct-start">Início da vigência</Label>
                <Input id="cct-start" type="date" value={form.startsOn} onChange={(e) => setForm((f) => ({ ...f, startsOn: e.target.value }))} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cct-end">Término (inclusivo; vazio = indeterminado)</Label>
                <Input id="cct-end" type="date" min={form.startsOn || undefined} value={form.endsOn} onChange={(e) => setForm((f) => ({ ...f, endsOn: e.target.value }))} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancelar</Button>
              <Button type="submit" disabled={create.isPending || update.isPending || !form.contractNumber.trim() || form.object.trim().length < 5 || !form.totalReais.trim()}>
                {dialog?.mode === "edit" ? "Salvar alterações" : "Registrar contrato"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={terminate !== null} onOpenChange={(o) => { if (!o) setTerminate(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Encerrar contrato</DialogTitle>
            <DialogDescription>O encerramento comercial não suspende licenças nem bloqueia o órgão (isso é feito em Licenças).</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Justificativa do encerramento" placeholder="Justificativa (obrigatória)" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setTerminate(null)}>Cancelar</Button>
            <Button disabled={reason.trim().length < 5 || terminateM.isPending}
              onClick={() => terminate && terminateM.mutate({ id: terminate.id, reason: reason.trim(), expectedRowVersion: terminate.rowVersion })}>
              Encerrar contrato
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
