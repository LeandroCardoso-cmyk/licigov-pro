/**
 * ACCESS-UX-01 — alternância de ambiente (Control Center × órgão) com isolamento de estado.
 *
 * Ordem: (1) confirma edição pendente; (2) o SERVIDOR valida o destino e registra a trilha (fail-closed para contas
 * de plataforma); (3) cancela e descarta TODO o cache do cliente (nenhuma resposta atrasada do órgão anterior é exibida
 * no novo); (4) grava o ambiente da sessão e a preferência do dispositivo; (5) recarrega a página no destino, de modo
 * que nenhum formulário, rascunho em memória ou autorização de outro tenant sobreviva à troca.
 */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { browserStorage } from "@/_core/sessionState";
import { confirmPendingLeave } from "@/lib/leaveGuard";
import { applyWorkspace, rememberLastWorkspace, type WorkspaceTarget } from "@/lib/workspaceContext";

export const WORKSPACE_DESTINATION: Record<WorkspaceTarget["target"], string> = {
  institutional: "/dashboard",
  control_center: "/admin",
};

export function useWorkspaceSwitch() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const record = trpc.organizations.recordWorkspaceSwitch.useMutation();
  const [error, setError] = useState<string | null>(null);

  const switchTo = useCallback(async (ws: WorkspaceTarget) => {
    if (!confirmPendingLeave()) return;
    setError(null);
    try {
      await record.mutateAsync(ws);
    } catch (e) {
      // Entrar num órgão SEM a validação/trilha do servidor nunca acontece. Voltar ao Control Center não concede acesso
      // a tenant algum (o Control Center aplica a própria autorização e o MFA), então segue mesmo se a trilha falhar —
      // ex.: política de MFA ligada e sessão só de senha, que precisa justamente chegar à tela de Segurança.
      if (ws.target === "institutional") {
        setError(e instanceof Error ? e.message : "Não foi possível alternar o ambiente.");
        return;
      }
    }
    await queryClient.cancelQueries();
    queryClient.clear();
    const storage = browserStorage();
    applyWorkspace(storage, ws);
    if (user?.id) rememberLastWorkspace(storage, user.id, ws);
    window.location.assign(WORKSPACE_DESTINATION[ws.target]);
  }, [queryClient, record, user?.id]);

  return { switchTo, pending: record.isPending, error };
}
