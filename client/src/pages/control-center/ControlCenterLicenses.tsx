/**
 * ADMIN-1 — Licenças por órgão e módulo (motor ÚNICO governado: transação + auditoria + histórico append-only).
 * Conceder, definir vigência/renovar, suspender e reativar; cada ação leva chave de idempotência (duplo clique ⇒ replay)
 * e a versão lida (edição concorrente ⇒ conflito, nada sobrescrito). Pares com licenças legadas DUPLICADAS ficam
 * bloqueados para mutação até reconciliação humana — a interface nunca escolhe nem apaga registro.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, History, KeyRound, Search, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { StatusTone } from "@/components/ui/statusStyles";
import { cn } from "@/lib/utils";
import {
  ControlCenterPage, EmptyBlock, ErrorBlock, LoadingBlock, formatCalendarDate, formatInstant, newIdempotencyKey,
} from "@/components/control-center/ControlCenterPage";

type Action = "grant" | "renew" | "suspend" | "reactivate";
type DomainCode = "processo_licitatorio" | "contratacao_direta" | "contratos" | "parecer_juridico" | "gestao_departamento";
const ACTION_LABELS: Record<Action, string> = { grant: "Conceder", renew: "Definir vigência / renovar", suspend: "Suspender", reactivate: "Reativar" };
const STATE_TONES: Record<string, StatusTone> = {
  active: "success", reactivated: "success", expiring_soon: "warning", scheduled: "info", expired: "danger", suspended: "danger", not_contracted: "neutral",
};
const EVENT_LABELS: Record<string, string> = { grant: "Concessão", renew: "Vigência / renovação", suspend: "Suspensão comercial", reactivate: "Reativação" };

interface Status {
  businessDomainCode: string; state: string; integrity: string; source: string; plan: string | null;
  validFrom: string | null; validUntil: string | null; daysRemaining: number | null; rowVersion: number | null; commercialStatus: string | null;
}

function actionsFor(s: Status): Action[] {
  if (s.integrity === "ambiguous") return [];
  if (s.state === "not_contracted") return ["grant"];
  if (s.commercialStatus === "suspended") return ["reactivate"];
  return ["renew", "suspend"];
}

export default function ControlCenterLicenses() {
  const [orgSearch, setOrgSearch] = useState("");
  const [orgId, setOrgId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<{ action: Action; status: Status; key: string } | null>(null);
  const [form, setForm] = useState({ plan: "professional", validFrom: "", validUntil: "", reason: "" });
  const [historyCode, setHistoryCode] = useState<DomainCode | null>(null);
  const utils = trpc.useUtils();

  const catalog = trpc.controlCenter.licenses.catalog.useQuery(undefined, { staleTime: Infinity });
  const orgs = trpc.controlCenter.licenses.organizations.useQuery(undefined, { retry: false });
  const integrity = trpc.controlCenter.licenses.integrity.useQuery(undefined, { retry: false });
  const enforcement = trpc.controlCenter.licenses.enforcement.useQuery(undefined, { retry: false });
  const byOrg = trpc.controlCenter.licenses.byOrganization.useQuery({ organizationId: orgId ?? 0 }, { enabled: orgId !== null, retry: false });
  const history = trpc.controlCenter.licenses.history.useQuery(
    { organizationId: orgId ?? 0, code: historyCode ?? undefined, limit: 100 },
    { enabled: orgId !== null && historyCode !== null, retry: false },
  );
  const mutate = trpc.controlCenter.licenses.mutate.useMutation({
    onSuccess: (r) => {
      toast.success(r.outcome === "replayed" ? "Esta mesma ação já havia sido registrada (nada foi duplicado)." : "Licença atualizada e auditada.");
      setDialog(null);
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      void utils.controlCenter.licenses.byOrganization.invalidate();
      void utils.controlCenter.licenses.history.invalidate();
      void utils.controlCenter.licenses.integrity.invalidate();
      void utils.controlCenter.overview.invalidate();
    },
  });

  const moduleName = useMemo(() => {
    const m = new Map<string, string>();
    for (const mod of catalog.data?.modules ?? []) m.set(mod.code, mod.name);
    return (code: string) => m.get(code) ?? code;
  }, [catalog.data]);
  const stateLabels = (catalog.data?.stateLabels ?? {}) as Record<string, string>;
  const filteredOrgs = (orgs.data ?? []).filter((o) => !orgSearch.trim() || o.nome.toLowerCase().includes(orgSearch.trim().toLowerCase()) || String(o.id) === orgSearch.trim());

  const openDialog = (action: Action, status: Status) => {
    // Renovar/reativar partem do término atual: deixar o campo como está mantém a vigência (nunca a apaga sem querer).
    setForm({ plan: status.plan ?? "professional", validFrom: "", validUntil: action === "renew" || action === "reactivate" ? status.validUntil ?? "" : "", reason: "" });
    setDialog({ action, status, key: newIdempotencyKey(`lic-${action}`) });
  };
  const needsReason = dialog && (dialog.action === "suspend" || dialog.action === "reactivate");
  const allowsTerm = dialog && dialog.action !== "suspend";

  return (
    <ControlCenterPage
      title="Licenças"
      description="Contratação por órgão e módulo. Suspender ou expirar NUNCA retém documentos: consultas e exportações do histórico continuam disponíveis."
      icon={KeyRound}
    >
      <div className="mb-6 grid gap-3 md:grid-cols-2">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3 text-sm">
          <ShieldCheck className="h-4 w-4 text-muted-foreground" />
          <span className="text-muted-foreground">Enforcement comercial:</span>
          {enforcement.data ? (
            <>
              <StatusBadge label={enforcement.data.mode === "off" ? "Desligado (padrão)" : enforcement.data.mode === "observe" ? "Observação" : "Aplicado"}
                tone={enforcement.data.mode === "enforce" ? "danger" : enforcement.data.mode === "observe" ? "info" : "neutral"} />
              {enforcement.data.mode !== "off" && (
                <span className="text-xs text-muted-foreground">
                  {enforcement.data.scope === "all" ? "todos os órgãos" : `órgãos: ${(enforcement.data.scope as number[]).join(", ") || "nenhum"}`}
                </span>
              )}
            </>
          ) : <span className="text-xs text-muted-foreground">—</span>}
          <span className="w-full text-xs text-muted-foreground">Alterado apenas por configuração do ambiente, nunca pela interface.</span>
        </div>
        <div className="rounded-lg border border-border bg-card p-3 text-sm">
          <p className="mb-1 font-medium text-foreground">Integridade dos registros</p>
          {integrity.isLoading && <p className="text-muted-foreground">Verificando…</p>}
          {integrity.error && <p className="text-destructive">{integrity.error.message}</p>}
          {integrity.data && (
            <div className="space-y-1 text-muted-foreground">
              <p>Governados: {integrity.data.governedPairs} · Legados únicos: {integrity.data.legacySinglePairs} · Ambíguos: {integrity.data.ambiguousPairs}</p>
              {integrity.data.ambiguousPairs > 0 && (
                <p className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" /> BLOCKED_DATA_RECONCILIATION — {integrity.data.ambiguousSample.map((a) => `órgão #${a.organizationId} · ${moduleName(a.businessDomainCode)} (${a.rows})`).join("; ")}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Órgãos</CardTitle>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Buscar órgão" value={orgSearch} onChange={(e) => setOrgSearch(e.target.value)} />
            </div>
          </CardHeader>
          <CardContent className="max-h-[32rem] space-y-1 overflow-y-auto">
            {orgs.isLoading && <LoadingBlock />}
            {orgs.error && <ErrorBlock message={orgs.error.message} />}
            {orgs.data && filteredOrgs.length === 0 && <p className="text-sm text-muted-foreground">Nenhum órgão.</p>}
            {filteredOrgs.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => { setOrgId(o.id); setHistoryCode(null); }}
                className={cn("w-full rounded-md px-3 py-2 text-left text-sm transition-colors",
                  orgId === o.id ? "bg-emerald-500/15 text-foreground" : "text-muted-foreground hover:bg-muted")}
              >
                <span className="block truncate font-medium text-foreground">{o.nome}</span>
                <span className="text-xs">#{o.id}{o.ativo ? "" : " · bloqueio institucional"}{o.clientId ? "" : " · sem cliente"}</span>
              </button>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-6">
          {orgId === null && <EmptyBlock icon={KeyRound} title="Selecione um órgão" description="A matriz de módulos e o histórico aparecem aqui." />}
          {byOrg.isLoading && <LoadingBlock />}
          {byOrg.error && <ErrorBlock message={byOrg.error.message} />}
          {byOrg.data && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{byOrg.data.organization.nome}</CardTitle>
                <CardDescription>Datas de calendário (fuso de Brasília). Sem término = vigência indeterminada.</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Módulo</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Plano</TableHead>
                      <TableHead>Vigência</TableHead>
                      <TableHead className="text-right">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {byOrg.data.statuses.map((s) => (
                      <TableRow key={s.businessDomainCode}>
                        <TableCell className="font-medium text-foreground">{moduleName(s.businessDomainCode)}</TableCell>
                        <TableCell className="space-x-1 whitespace-nowrap">
                          <StatusBadge label={stateLabels[s.state] ?? s.state} tone={STATE_TONES[s.state] ?? "neutral"} />
                          {s.integrity === "ambiguous" && <StatusBadge label="Reconciliação humana pendente" tone="warning" />}
                          {s.integrity === "invalid_date" && <StatusBadge label="Data inválida" tone="warning" />}
                          {s.source === "legacy" && <StatusBadge label="Registro legado" tone="neutral" />}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{s.plan ?? "—"}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {s.state === "not_contracted" ? "—" : `${formatCalendarDate(s.validFrom)} → ${s.validUntil ? formatCalendarDate(s.validUntil) : "indeterminada"}`}
                          {s.daysRemaining !== null && s.daysRemaining >= 0 && <span className="block text-xs">{s.daysRemaining} dia(s) restantes</span>}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right">
                          <div className="flex justify-end gap-1">
                            {actionsFor(s).map((a) => (
                              <Button key={a} size="sm" variant={a === "suspend" ? "outline" : "default"} onClick={() => openDialog(a, s)}>{ACTION_LABELS[a]}</Button>
                            ))}
                            <Button size="sm" variant="ghost" aria-label="Histórico" onClick={() => setHistoryCode(s.businessDomainCode as DomainCode)}>
                              <History className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {historyCode && orgId !== null && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4" /> Histórico — {moduleName(historyCode)}</CardTitle>
                <CardDescription>Registro append-only: cada mutação fica preservada com autor, justificativa e situação anterior/posterior.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {history.isLoading && <LoadingBlock />}
                {history.error && <ErrorBlock message={history.error.message} />}
                {history.data && history.data.length === 0 && <p className="text-muted-foreground">Sem eventos governados para este módulo.</p>}
                {history.data?.map((e) => {
                  const after = (() => { try { return JSON.parse(e.afterJson) as { validFrom?: string; validUntil?: string | null; plan?: string }; } catch { return {}; } })();
                  return (
                    <div key={e.id} className="rounded-md border border-border p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{EVENT_LABELS[e.action] ?? e.action}</span>
                        <span className="text-xs text-muted-foreground">{formatInstant(e.createdAt)} · usuário #{e.actorUserId}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Plano {after.plan ?? "—"} · {formatCalendarDate(after.validFrom)} → {after.validUntil ? formatCalendarDate(after.validUntil) : "indeterminada"}
                        {e.reason ? ` · Justificativa: ${e.reason}` : ""}
                      </p>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-md">
          {dialog && (
            <>
              <DialogHeader>
                <DialogTitle>{ACTION_LABELS[dialog.action]} — {moduleName(dialog.status.businessDomainCode)}</DialogTitle>
                <DialogDescription>
                  {dialog.action === "suspend"
                    ? "Suspensão comercial: novas operações exclusivas do módulo só são restringidas se o enforcement estiver aplicado ao órgão. Documentos e histórico permanecem acessíveis."
                    : "Registro auditado com a sua identidade, data/hora e versão."}
                </DialogDescription>
              </DialogHeader>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (orgId === null) return;
                  mutate.mutate({
                    organizationId: orgId,
                    code: dialog.status.businessDomainCode as DomainCode,
                    action: dialog.action,
                    plan: dialog.action === "grant" ? (form.plan as "trial" | "basic" | "professional" | "enterprise") : undefined,
                    validFrom: allowsTerm && form.validFrom ? form.validFrom : undefined,
                    // Reativar com término vazio MANTÉM a vigência atual (o servidor também trata assim).
                    validUntil: !allowsTerm ? undefined : dialog.action === "reactivate" ? (form.validUntil || undefined) : (form.validUntil || null),
                    reason: form.reason.trim() || null,
                    expectedRowVersion: dialog.status.rowVersion ?? undefined,
                    idempotencyKey: dialog.key,
                  });
                }}
              >
                {dialog.action === "grant" && (
                  <div className="grid gap-1.5">
                    <Label>Plano</Label>
                    <Select value={form.plan} onValueChange={(v) => setForm((f) => ({ ...f, plan: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["trial", "basic", "professional", "enterprise"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {allowsTerm && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {dialog.action === "grant" && (
                      <div className="grid gap-1.5"><Label htmlFor="lic-from">Início</Label><Input id="lic-from" type="date" value={form.validFrom} onChange={(e) => setForm((f) => ({ ...f, validFrom: e.target.value }))} /></div>
                    )}
                    <div className="grid gap-1.5">
                      <Label htmlFor="lic-until">Término (opcional)</Label>
                      <Input id="lic-until" type="date" value={form.validUntil} onChange={(e) => setForm((f) => ({ ...f, validUntil: e.target.value }))} />
                      <p className="text-xs text-muted-foreground">
                        {dialog.action === "reactivate"
                          ? "Vazio mantém o término atual."
                          : "Vazio = vigência indeterminada."}
                      </p>
                    </div>
                  </div>
                )}
                <div className="grid gap-1.5">
                  <Label htmlFor="lic-reason">Justificativa{needsReason ? " *" : " (opcional)"}</Label>
                  <Textarea id="lic-reason" rows={2} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancelar</Button>
                  <Button type="submit" disabled={mutate.isPending || Boolean(needsReason && form.reason.trim().length < 5)}>
                    {dialog.action === "suspend" ? "Registrar suspensão" : dialog.action === "reactivate" ? "Registrar reativação" : dialog.action === "grant" ? "Registrar concessão" : "Registrar vigência"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </ControlCenterPage>
  );
}
