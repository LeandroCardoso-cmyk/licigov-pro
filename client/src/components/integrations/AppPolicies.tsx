/** MCP-REAL-READINESS-02 — habilitação por aplicativo no órgão. A tela só pede; quem decide e confere é o servidor. */
import { useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { appStatus } from "./appStatus";
import { mcpTrpc, useMcpUtils, type McpOutputs } from "./mcpTrpc";

type App = McpOutputs["overview"]["apps"][number];
type Scope = App["policy"]["scopes"][number];
interface Props { apps: readonly App[]; organizationId: number; organizationName: string; canEnable: boolean }

export function AppPolicies({ apps, organizationId, organizationName, canEnable }: Props) {
  const utils = useMcpUtils();
  const [target, setTarget] = useState<{ app: App; enable: boolean } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<Scope>>(new Set());
  const save = mcpTrpc.setAppPolicy.useMutation({
    onSuccess: () => { toast.success("Habilitação registrada."); setTarget(null); void utils.invalidate(); },
    onError: (e) => { toast.error(e.message); void utils.invalidate(); },
  });
  const open = (app: App, enable: boolean) => {
    setSelected(new Set(app.policy.scopes.length > 0 ? app.policy.scopes : app.availableScopes.map((s) => s.scope)));
    setTarget({ app, enable });
  };
  const confirm = () => {
    if (!target) return;
    save.mutate({ screenOrganizationId: organizationId, clientId: target.app.clientId, enabled: target.enable, scopes: target.enable ? [...selected] : [], expectedRowVersion: target.app.policy.rowVersion });
  };
  if (apps.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Aplicativos com habilitação própria</CardTitle>
        <CardDescription>Além da política do órgão, estes aplicativos precisam ser liberados para o órgão e habilitados aqui.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {apps.map((app) => {
            const status = appStatus(app);
            return (
              <li key={app.clientId} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">{app.name} <Badge variant={app.state === "available" ? "default" : "secondary"}>{status.label}</Badge></p>
                  <p className="text-xs text-muted-foreground">{status.detail}</p>
                  {app.policy.enabled && <p className="text-xs text-muted-foreground">{app.availableScopes.filter((s) => app.policy.scopes.includes(s.scope)).map((s) => s.label).join(" · ")}</p>}
                </div>
                {app.policy.enabled
                  ? <Button size="sm" variant="outline" onClick={() => open(app, false)}>Desligar</Button>
                  : app.released && canEnable && <Button size="sm" variant="outline" onClick={() => open(app, true)}>Habilitar</Button>}
              </li>
            );
          })}
        </ul>
      </CardContent>
      <AlertDialog open={target !== null} onOpenChange={(o) => { if (!o) setTarget(null); }}>
        {target && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{target.enable ? "Habilitar" : "Desligar"} {target.app.name} em {organizationName}?</AlertDialogTitle>
              <AlertDialogDescription>
                {target.enable
                  ? `Cada pessoa ainda precisará autorizar a própria conexão. O que for consultado será enviado ao provedor (${target.app.redirectHosts.join(", ")}).`
                  : "O acesso termina na hora para todas as pessoas deste órgão. Se for habilitado de novo, cada uma terá de autorizar outra vez."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {target.enable && (
              <fieldset className="space-y-3" disabled={save.isPending}>
                <legend className="mb-2 text-sm font-medium">Consultas permitidas</legend>
                {target.app.availableScopes.map((s) => (
                  <div key={s.scope} className="flex items-start gap-3">
                    <Checkbox
                      id={`app-scope-${s.scope}`} checked={selected.has(s.scope)}
                      onCheckedChange={(v) => setSelected((prev) => { const next = new Set(prev); if (v) next.add(s.scope); else next.delete(s.scope); return next; })}
                    />
                    <Label htmlFor={`app-scope-${s.scope}`} className="block font-normal leading-snug">
                      <span className="font-medium">{s.label}</span>
                      <span className="block text-xs text-muted-foreground">{s.description}</span>
                    </Label>
                  </div>
                ))}
              </fieldset>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction disabled={save.isPending || (target.enable && selected.size === 0)} onClick={(e) => { e.preventDefault(); confirm(); }}>
                {target.enable ? "Habilitar" : "Desligar"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Card>
  );
}
