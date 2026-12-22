/**
 * ADMIN-1 — Clientes comerciais (CRM do fornecedor). Cliente ≠ tenant: o cliente existe antes da organização e pode
 * ser vinculado a uma organização existente ou implantado pelo onboarding já existente. A situação comercial é
 * informativa — o acesso do órgão é governado pelas licenças.
 */
import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Briefcase, Plus, Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { StatusTone } from "@/components/ui/statusStyles";
import {
  ControlCenterPage, EmptyBlock, ErrorBlock, LoadingBlock, formatCnpj, newIdempotencyKey,
} from "@/components/control-center/ControlCenterPage";
import { LocationFields } from "@/components/control-center/LocationFields";
import { CnpjLookupButton } from "@/components/control-center/CnpjLookupPanel";
import { commercialClientStatusLabel } from "@shared/commercialClientStatus";

export const CLIENT_STATUS_TONES: Record<string, StatusTone> = {
  prospect: "neutral", onboarding: "info", active: "success", suspended: "warning", terminated: "danger",
};

const EMPTY = { legalName: "", cnpj: "", uf: "", municipio: "", contactName: "", contactRole: "", contactEmail: "", contactPhone: "" };

export default function ControlCenterClients() {
  const [, navigate] = useLocation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [intentKey, setIntentKey] = useState(() => newIdempotencyKey("client"));
  const statuses = trpc.controlCenter.clients.statuses.useQuery(undefined, { staleTime: Infinity });
  const filter = useMemo(() => ({
    search: search.trim() || undefined,
    status: status === "all" ? undefined : (status as "prospect" | "onboarding" | "active" | "suspended" | "terminated"),
  }), [search, status]);
  const list = trpc.controlCenter.clients.list.useQuery(filter, { retry: false });
  const utils = trpc.useUtils();
  const create = trpc.controlCenter.clients.create.useMutation({
    onSuccess: (res) => {
      toast.success(res.replayed ? "Cliente já registrado por esta mesma solicitação." : "Cliente registrado.");
      setOpen(false);
      setForm(EMPTY);
      setIntentKey(newIdempotencyKey("client"));
      void utils.controlCenter.clients.list.invalidate();
      navigate(`/admin/clientes/${res.client.id}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const labels = statuses.data?.labels as Record<string, string> | undefined;
  const statusLabel = (s: string) => labels?.[s] ?? commercialClientStatusLabel(s);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <ControlCenterPage
      title="Clientes"
      description="Órgãos clientes ou em prospecção. Converta solicitações em Solicitações; vincule ou implante a organização no detalhe do cliente."
      icon={Briefcase}
      actions={<Button onClick={() => setOpen(true)}><Plus className="mr-2 h-4 w-4" /> Novo cliente</Button>}
    >
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Buscar por nome, município ou CNPJ" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-56"><SelectValue placeholder="Situação" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as situações</SelectItem>
            {(statuses.data?.statuses ?? []).map((s) => <SelectItem key={s} value={s}>{statusLabel(s)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {list.isLoading && <LoadingBlock />}
      {list.error && <ErrorBlock message={list.error.message} />}
      {list.data && list.data.length === 0 && (
        <EmptyBlock icon={Briefcase} title="Nenhum cliente encontrado" description="Registre um cliente ou converta uma solicitação recebida." />
      )}
      {list.data && list.data.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>CNPJ</TableHead>
                <TableHead>Município/UF</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Organização</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.map((c) => (
                <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/admin/clientes/${c.id}`)}>
                  <TableCell className="font-medium text-foreground">{c.legalName}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatCnpj(c.cnpj)}</TableCell>
                  <TableCell className="text-muted-foreground">{[c.municipio, c.uf].filter(Boolean).join("/") || "—"}</TableCell>
                  <TableCell><StatusBadge label={statusLabel(c.commercialStatus)} tone={CLIENT_STATUS_TONES[c.commercialStatus] ?? "neutral"} /></TableCell>
                  <TableCell className="text-muted-foreground">{c.organizationId ? `#${c.organizationId}` : "Não vinculada"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Novo cliente</DialogTitle>
            <DialogDescription>Só a razão social é obrigatória. CNPJ duplicado é recusado (vincule o cliente existente).</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate({
                legalName: form.legalName.trim(),
                cnpj: form.cnpj.trim() || null,
                uf: form.uf.trim().toUpperCase() || null,
                municipio: form.municipio.trim() || null,
                contactName: form.contactName.trim() || null,
                contactRole: form.contactRole.trim() || null,
                contactEmail: form.contactEmail.trim() || null,
                contactPhone: form.contactPhone.trim() || null,
                idempotencyKey: intentKey,
              });
            }}
          >
            <div className="grid gap-1.5"><Label htmlFor="cc-legal">Razão social / órgão *</Label><Input id="cc-legal" required minLength={3} value={form.legalName} onChange={set("legalName")} /></div>
            <div className="grid gap-1.5">
              <Label htmlFor="cc-cnpj">CNPJ</Label>
              <Input id="cc-cnpj" inputMode="numeric" placeholder="00.000.000/0000-00" value={form.cnpj} onChange={set("cnpj")} />
              <CnpjLookupButton cnpj={form.cnpj} form={form} onApply={setForm} testIdPrefix="cc-new" />
            </div>
            <LocationFields
              idPrefix="cc-new"
              value={{ uf: form.uf, municipio: form.municipio }}
              onChange={(loc) => setForm((f) => ({ ...f, uf: loc.uf, municipio: loc.municipio }))}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5"><Label htmlFor="cc-cn">Contato</Label><Input id="cc-cn" value={form.contactName} onChange={set("contactName")} /></div>
              <div className="grid gap-1.5"><Label htmlFor="cc-cr">Cargo</Label><Input id="cc-cr" value={form.contactRole} onChange={set("contactRole")} /></div>
              <div className="grid gap-1.5"><Label htmlFor="cc-ce">E-mail</Label><Input id="cc-ce" type="email" value={form.contactEmail} onChange={set("contactEmail")} /></div>
              <div className="grid gap-1.5"><Label htmlFor="cc-cp">Telefone</Label><Input id="cc-cp" value={form.contactPhone} onChange={set("contactPhone")} /></div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={create.isPending}>Registrar cliente</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </ControlCenterPage>
  );
}
