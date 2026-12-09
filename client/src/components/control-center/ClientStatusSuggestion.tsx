/**
 * ADMIN-UX-02 (UX-19) — sugestão NÃO vinculante: o cliente tem contrato comercial vigente mas a situação ainda é de
 * prospecção/implantação. Nada muda sozinho: a mudança só acontece se o usuário confirmar, pelo MESMO mecanismo
 * existente (`clients.setStatus`, com CAS e auditoria). Não toca licenças, organização nem enforcement.
 */
import React, { useState } from "react";
import { toast } from "sonner";
import { Lightbulb } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { shouldSuggestActiveStatus } from "./clientStatusSuggestionRule";

export function ClientStatusSuggestion({
  clientId,
  commercialStatus,
  statusLabel,
  expectedRowVersion,
  onChanged,
}: {
  clientId: number;
  commercialStatus: string;
  statusLabel: string;
  expectedRowVersion: number;
  onChanged: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const contracts = trpc.controlCenter.contracts.list.useQuery({ clientId }, { retry: false });
  const setStatus = trpc.controlCenter.clients.setStatus.useMutation({
    onSuccess: () => { toast.success("Situação comercial registrada: Cliente ativo."); onChanged(); },
    onError: (e) => { toast.error(e.message); onChanged(); },
  });
  const suggestion = shouldSuggestActiveStatus(commercialStatus, contracts.data ?? []);
  if (dismissed || !suggestion) return null;

  return (
    <div
      role="note"
      className="flex flex-col gap-2 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100"
      data-testid="client-status-suggestion"
    >
      <p className="flex items-start gap-2">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Há contrato comercial ativado ({suggestion.contractNumber}), mas a situação ainda é <strong>{statusLabel}</strong>. Deseja registrar
          <strong> Cliente ativo</strong>? É só uma sugestão — nada muda sem a sua confirmação, e licenças não são afetadas.
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={setStatus.isPending}
          onClick={() => setStatus.mutate({ id: clientId, status: "active", reason: null, expectedRowVersion })}
          data-testid="client-status-suggestion-apply"
        >
          Registrar “Cliente ativo”
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDismissed(true)}>Agora não</Button>
      </div>
    </div>
  );
}
