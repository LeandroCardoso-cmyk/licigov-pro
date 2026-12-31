/** EXP-V21 B1 — console de assistentes conectados: como conectar, minhas conexões, atividade e política do órgão. */
import { useState } from "react";
import { Copy, Plug } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { AppPolicies } from "./AppPolicies";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/PageHeader";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { activityLabel, OUTCOME_LABEL, summarizeActivity } from "./activity";
import { mcpTrpc, useMcpUtils, type McpOutputs } from "./mcpTrpc";

type Connection = McpOutputs["overview"]["connections"][number];
const STATUS: Record<Connection["status"], string> = { active: "Ativa", expired: "Vencida", revoked: "Desconectada", pending: "Pendente", reauthorize: "Exige nova autorização" };
const DATE_TIME = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const when = (d: Date | null): string => (d ? DATE_TIME.format(d) : "nunca");

export default function ConnectionsPage() {
  const overview = mcpTrpc.overview.useQuery();
  if (overview.isLoading) return <p className="container py-8 text-sm text-muted-foreground">Carregando…</p>;
  if (overview.error || !overview.data) return <p className="container py-8 text-sm text-destructive" role="alert">{overview.error?.message ?? "Não foi possível carregar."}</p>;
  const d = overview.data;
  return (
    <div>
      <PageHeader icon={Plug} title="Assistentes conectados" description="Consulte processos e prepare rascunhos por um assistente, com o seu acesso." />
      <div className="container space-y-6 py-6">
        {d.availability === "available" ? <HowToConnect serverUrl={d.serverUrl} clients={d.clients.filter((c) => c.available)} /> : (
          <Card><CardHeader>
            <CardTitle className="text-base">Conexão indisponível</CardTitle>
            <CardDescription>
              {d.availability === "flag_off" ? "A conexão com assistentes ainda não foi liberada para este órgão."
                : d.canManage ? "Libere a conexão na política do órgão, abaixo." : "Peça à administração do órgão para liberar a conexão."}
            </CardDescription>
          </CardHeader></Card>
        )}
        <ConnectionList title="Minhas conexões" connections={d.connections} mode="own" />
        {d.canManage && d.availability !== "flag_off" && <Policy policy={d.policy} appsOn={d.apps.filter((a) => a.policy.enabled).map((a) => a.name)} />}
        {d.canManage && (d.availability !== "flag_off" || d.apps.some((a) => a.policy.enabled)) && <AppPolicies apps={d.apps} organizationId={d.organizationId} organizationName={d.organizationName} canEnable={d.availability === "available"} />}
        {d.canManage && <OrganizationConnections />}
        <Activity canManage={d.canManage} />
      </div>
    </div>
  );
}

function HowToConnect({ serverUrl, clients }: { serverUrl: string; clients: McpOutputs["overview"]["clients"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Conectar</CardTitle>
        <CardDescription>No assistente, adicione um conector personalizado com o endereço abaixo e autorize na tela que se abre.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded bg-muted px-2 py-1 text-sm">{serverUrl}</code>
          <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(serverUrl).then(() => toast.success("Endereço copiado."), () => toast.error("Copie o endereço manualmente.")); }}>
            <Copy className="mr-1 h-4 w-4" aria-hidden />Copiar
          </Button>
        </div>
        <ul className="space-y-1 text-sm text-muted-foreground">
          {clients.map((c) => <li key={c.clientId}><span className="font-medium text-foreground">{c.name}</span>: {c.note}</li>)}
        </ul>
      </CardContent>
    </Card>
  );
}

function ConnectionList({ title, connections, mode }: { title: string; connections: readonly Connection[]; mode: "own" | "organization" }) {
  const utils = useMcpUtils();
  const [target, setTarget] = useState<Connection | null>(null);
  const options = { onSuccess: () => { toast.success("Assistente desconectado."); setTarget(null); void utils.invalidate(); }, onError: (e: { message: string }) => { toast.error(e.message); } };
  const own = mcpTrpc.revokeOwn.useMutation(options);
  const any = mcpTrpc.revokeAny.useMutation(options);
  const mutation = mode === "own" ? own : any;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        {connections.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma conexão.</p> : (
          <ul className="divide-y">
            {connections.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">{c.clientName}{mode === "organization" && <span className="font-normal text-muted-foreground"> · {c.userName ?? `Usuário nº ${c.userId}`}</span>}{" "}
                    <Badge variant={c.status === "active" ? "default" : "secondary"}>{STATUS[c.status]}</Badge></p>
                  <p className="text-xs text-muted-foreground">{c.scopes.map((s) => s.label).join(" · ")}</p>
                  <p className="text-xs text-muted-foreground">Último uso: {when(c.lastUsedAt)}. {c.status === "revoked" ? `Desconectada em ${when(c.revokedAt)}.` : `Vence em ${when(c.expiresAt)}.`}</p>
                </div>
                {(c.status === "active" || c.status === "reauthorize") && <Button size="sm" variant="outline" onClick={() => setTarget(c)}>Desconectar</Button>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <AlertDialog open={target !== null} onOpenChange={(open) => { if (!open) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desconectar {target?.clientName}?</AlertDialogTitle>
            <AlertDialogDescription>O acesso termina na hora. O que já foi registrado permanece. Para usar de novo, será preciso autorizar outra vez.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={mutation.isPending} onClick={(e) => { e.preventDefault(); if (target) mutation.mutate({ id: target.id }); }}>Desconectar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function OrganizationConnections() {
  const q = mcpTrpc.organizationConnections.useQuery();
  return q.data ? <ConnectionList title="Conexões do órgão" connections={q.data.connections} mode="organization" /> : null;
}

function Policy({ policy, appsOn }: { policy: McpOutputs["overview"]["policy"]; appsOn: readonly string[] }) {
  const utils = useMcpUtils();
  const save = mcpTrpc.setPolicy.useMutation({ onSuccess: () => { toast.success("Política registrada."); void utils.invalidate(); }, onError: (e) => { toast.error(e.message); void utils.invalidate(); } });
  const set = (enabled: boolean, writeEnabled: boolean) => save.mutate({ enabled, writeEnabled, expectedRowVersion: policy.rowVersion });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Política do órgão</CardTitle>
        <CardDescription>As consultas feitas por assistentes saem da plataforma para o provedor do assistente escolhido por cada pessoa.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch id="mcp-enabled" checked={policy.enabled} disabled={save.isPending} onCheckedChange={(v) => set(v, false)} />
          <Label htmlFor="mcp-enabled">Permitir que as pessoas do órgão conectem assistentes</Label>
        </div>
        {policy.enabled && appsOn.length > 0 && <p className="text-xs text-muted-foreground">Desligar também desliga {appsOn.map((n) => `o ${n}`).join(" e ")} e encerra as conexões correspondentes. Para voltar, será preciso habilitar e autorizar de novo.</p>}
        <div className="flex items-center gap-3">
          <Switch id="mcp-write" checked={policy.writeEnabled} disabled={save.isPending || !policy.enabled} onCheckedChange={(v) => set(true, v)} />
          <Label htmlFor="mcp-write">Permitir também criar tarefas e preparar rascunhos</Label>
        </div>
      </CardContent>
    </Card>
  );
}

function Activity({ canManage }: { canManage: boolean }) {
  const [scope, setScope] = useState<"own" | "organization">("own");
  const q = mcpTrpc.activity.useQuery({ limit: 100, scope });
  const entries = summarizeActivity(q.data?.entries ?? []);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">Atividade</CardTitle>
        {canManage && <Button size="sm" variant="ghost" onClick={() => setScope(scope === "own" ? "organization" : "own")}>{scope === "own" ? "Ver a do órgão" : "Ver só a minha"}</Button>}
      </CardHeader>
      <CardContent>
        {q.error ? <p className="text-sm text-destructive" role="alert">{q.error.message}</p> : entries.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma atividade registrada.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Quando</TableHead>{scope === "organization" && <TableHead>Pessoa</TableHead>}<TableHead>Operação</TableHead><TableHead>Resultado</TableHead></TableRow></TableHeader>
            <TableBody>
              {entries.slice(0, 50).map((e) => (
                <TableRow key={`${e.correlationId}:${e.tool}`}>
                  <TableCell className="whitespace-nowrap">{when(e.createdAt)}</TableCell>
                  {scope === "organization" && <TableCell>{e.userName ?? `Usuário nº ${e.userId}`}</TableCell>}
                  <TableCell>{activityLabel(e.tool)}</TableCell>
                  <TableCell>{OUTCOME_LABEL[e.outcome]}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
