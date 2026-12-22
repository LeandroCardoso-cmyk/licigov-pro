/**
 * ADMIN-1 — Equipe da plataforma: administradores, capacidades delegadas pelo Owner (histórico preservado) e
 * promoção/rebaixamento de administradores (fluxo existente, auditado, com proteção do último admin e do último Owner).
 * Usuários dos órgãos nunca recebem autoridade de plataforma por aqui; papéis de plataforma não dão autoridade institucional.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Users } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AdminUsersTable } from "@/components/admin/AdminUsersTable";
import { ControlCenterPage, ErrorBlock, LoadingBlock, formatInstant } from "@/components/control-center/ControlCenterPage";
import { useControlCenterAuthority } from "@/components/control-center/useControlCenterAuthority";

type Capability = "platform.owner" | "commercial.manage" | "finance.manage" | "licensing.manage" | "tenant.support";

export default function ControlCenterStaff() {
  const { user } = useAuth();
  const { isOwner, governed, canManageStaff } = useControlCenterAuthority();
  const utils = trpc.useUtils();
  const staff = trpc.controlCenter.staff.list.useQuery(undefined, { retry: false });
  const history = trpc.controlCenter.staff.history.useQuery({ limit: 50 }, { retry: false });
  const users = trpc.admin.listUsers.useQuery(undefined, { retry: false, enabled: canManageStaff });
  const [roleChange, setRoleChange] = useState<{ userId: number; kind: "promote" | "demote" } | null>(null);

  const refresh = () => {
    void utils.controlCenter.staff.list.invalidate();
    void utils.controlCenter.staff.history.invalidate();
    void utils.controlCenter.me.invalidate();
    void utils.admin.listUsers.invalidate();
  };
  const grant = trpc.controlCenter.staff.grant.useMutation({ onSuccess: (r) => { toast.success(r.changed ? "Capacidade concedida." : "Capacidade já estava concedida."); refresh(); }, onError: (e) => toast.error(e.message) });
  const revoke = trpc.controlCenter.staff.revoke.useMutation({ onSuccess: (r) => { toast.success(r.changed ? "Capacidade revogada." : "Capacidade já não estava ativa."); refresh(); }, onError: (e) => toast.error(e.message) });
  const promote = trpc.admin.promoteToAdmin.useMutation({ onSuccess: () => { toast.success("Usuário promovido a administrador da plataforma."); setRoleChange(null); refresh(); }, onError: (e) => { toast.error(e.message); setRoleChange(null); } });
  const demote = trpc.admin.demoteFromAdmin.useMutation({ onSuccess: () => { toast.success("Administrador rebaixado."); setRoleChange(null); refresh(); }, onError: (e) => { toast.error(e.message); setRoleChange(null); } });

  const labels = (staff.data?.labels ?? {}) as Record<string, { label: string; description: string }>;
  const capabilities = (staff.data?.capabilities ?? []) as Capability[];

  return (
    <ControlCenterPage
      title="Equipe da plataforma"
      description={governed
        ? "Modo governado: capacidades são concedidas e revogadas pelo Owner; cada ato é auditado."
        : "Modo de transição: sem Owner designado, os administradores mantêm o acesso atual. Concessões de capacidade exigem o Owner (bootstrap governado)."}
      icon={Users}
    >
      {staff.isLoading && <LoadingBlock />}
      {staff.error && <ErrorBlock message={staff.error.message} />}
      {staff.data && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Administradores e capacidades</CardTitle>
            <CardDescription>{isOwner ? "Clique em uma capacidade para conceder ou revogar." : "Somente o Owner altera capacidades."}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Administrador</TableHead>
                  {capabilities.map((c) => <TableHead key={c} title={labels[c]?.description}>{labels[c]?.label ?? c}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {staff.data.members.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <span className="block font-medium text-foreground">{m.name || "Sem nome"}</span>
                      <span className="text-xs text-muted-foreground">{m.email} · último acesso {formatInstant(m.lastSignedIn)}</span>
                    </TableCell>
                    {capabilities.map((c) => {
                      const has = (m.capabilities as string[]).includes(c);
                      const effective = has || (!governed && c !== "platform.owner");
                      return (
                        <TableCell key={c}>
                          {isOwner ? (
                            <Button
                              size="sm"
                              variant={has ? "default" : "outline"}
                              disabled={grant.isPending || revoke.isPending}
                              onClick={() => (has ? revoke : grant).mutate({ userId: m.id, capability: c })}
                              aria-label={`${has ? "Revogar" : "Conceder"} ${labels[c]?.label ?? c} para ${m.name ?? m.id}`}
                            >
                              {has ? "Concedida" : "Conceder"}
                            </Button>
                          ) : (
                            <StatusBadge label={has ? "Concedida" : effective ? "Transição" : "—"} tone={has ? "success" : effective ? "warning" : "neutral"} />
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {canManageStaff && users.data && user && (
        <div className="mb-6">
          <AdminUsersTable
            users={users.data}
            currentUserId={user.id}
            promotePending={promote.isPending}
            demotePending={demote.isPending}
            onPromote={(userId) => setRoleChange({ userId, kind: "promote" })}
            onDemote={(userId) => setRoleChange({ userId, kind: "demote" })}
          />
        </div>
      )}
      {users.error && <ErrorBlock message={users.error.message} />}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Histórico de concessões</CardTitle>
          <CardDescription>Concessões vigentes e encerradas (nada é apagado).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {history.isLoading && <LoadingBlock />}
          {history.data && history.data.length === 0 && <p className="text-muted-foreground">Nenhuma concessão registrada.</p>}
          {history.data?.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2">
              <span className="text-foreground">Usuário #{h.userId} · {labels[h.capability]?.label ?? h.capability}</span>
              <span className="text-xs text-muted-foreground">
                {h.grantSource === "cli_bootstrap" ? "bootstrap governado" : `por #${h.grantedByUserId}`} em {formatInstant(h.grantedAt)}
                {h.revokedAt ? ` · revogada por #${h.revokedByUserId} em ${formatInstant(h.revokedAt)}` : " · vigente"}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <AlertDialog open={roleChange !== null} onOpenChange={(o) => { if (!o) setRoleChange(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{roleChange?.kind === "promote" ? "Promover a administrador da plataforma" : "Rebaixar administrador"}</AlertDialogTitle>
            <AlertDialogDescription>
              {roleChange?.kind === "promote"
                ? "A conta passa a acessar o Control Center. Não recebe autoridade institucional sobre nenhum órgão."
                : "A conta perde o acesso ao Control Center. O último administrador e o último Owner não podem ser rebaixados."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => roleChange && (roleChange.kind === "promote" ? promote : demote).mutate({ userId: roleChange.userId })}>
              {roleChange?.kind === "promote" ? "Promover" : "Rebaixar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ControlCenterPage>
  );
}
