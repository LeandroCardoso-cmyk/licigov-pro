import React from "react";
import { trpc } from "../../lib/trpc";
import ExternalLegalOpinionCard from "./ExternalLegalOpinionCard";

/**
 * LegalOpinionPanel — REAL (tRPC). PROMPT 13 / Frente F.
 *
 * Acompanhamento da solicitação de parecer ao domínio Parecer Jurídico (fonte única: solicitação institucional). A
 * solicitação é idempotente no servidor: com pedido ativo, não há novo envio. Este módulo nunca redige parecer.
 *
 * PROMPT 16 / LICIGOV-MODULAR — o parecer também pode ser produzido FORA do LiciGov Pro (Procuradoria em outro sistema): o registro
 * externo fica sempre disponível no módulo contratado. A solicitação interna só aparece quando o órgão tem o módulo Parecer Jurídico;
 * a exigência jurídica é a mesma nos dois casos (nunca mensagem comercial como condição de continuidade).
 */

export interface LegalOpinionPanelProps {
  workspaceId: string;
  requiresLegalOpinion: boolean;
  readOnly?: boolean;
}

function fmt(v: string | null): string {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

const STATE_CLASSES: Record<string, string> = {
  parecer_disponivel: "text-green-700 dark:text-green-300",
  devolvido: "text-amber-700 dark:text-amber-300",
  aguardando_complementacao: "text-amber-700 dark:text-amber-300",
  resposta_sem_parecer_governado: "text-amber-700 dark:text-amber-300",
  // PROMPT 14.1 — parecer preservado, mas sem correspondência com o estado atual: requer nova manifestação.
  parecer_desatualizado: "text-amber-700 dark:text-amber-300",
  parecer_sem_vinculo_material: "text-amber-700 dark:text-amber-300",
};

export default function LegalOpinionPanel({ workspaceId, requiresLegalOpinion, readOnly = false }: LegalOpinionPanelProps) {
  const utils = trpc.useUtils();
  const tracking = trpc.directProcurement.getLegalOpinionTracking.useQuery({ workspaceId });
  const legalModule = trpc.businessDomain.getDomainStatus.useQuery({ code: "parecer_juridico" });
  // Sem resposta (erro/carregando) o pedido interno não é escondido de quem já o usa: só o "não licenciado" explícito o oculta.
  const internalAvailable = legalModule.data ? legalModule.data.licensed : true;
  const [purpose, setPurpose] = React.useState("");
  const request = trpc.directProcurement.requestLegalOpinion.useMutation({
    onSuccess: () => {
      void utils.directProcurement.getLegalOpinionTracking.invalidate({ workspaceId });
      void utils.directProcurement.loadProcess.invalidate({ workspaceId });
    },
  });
  const t = tracking.data;

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Parecer Jurídico</h3>
      <p className="text-xs text-muted-foreground">
        {requiresLegalOpinion
          ? "Exigido para este processo. Vincule o parecer jurídico produzido internamente ou externamente; você pode continuar elaborando os documentos preparatórios enquanto isso."
          : "Este fluxo não exige parecer jurídico; um parecer pode ser solicitado ou registrado se necessário."}
      </p>
      {t && internalAvailable && (
        <div className="space-y-0.5 rounded-md bg-muted px-3 py-2 text-xs" data-testid="legal-opinion-tracking">
          <p className={`font-medium ${STATE_CLASSES[t.state] ?? "text-foreground"}`}>{t.label}</p>
          {t.requestId && <p className="text-muted-foreground">Solicitado em {fmt(t.requestedAt)} · atualizado em {fmt(t.updatedAt)}{t.totalRequests > 1 ? ` · ${t.totalRequests} solicitações no histórico` : ""}</p>}
        </div>
      )}
      {!readOnly && internalAvailable && t?.canRequest && (
        <>
          <textarea value={purpose} onChange={(e) => setPurpose(e.target.value)} rows={2} placeholder="Finalidade / pontos para análise (opcional)"
            className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          <button type="button" onClick={() => request.mutate({ workspaceId, purpose: purpose.trim() || undefined })} disabled={request.isPending}
            className="w-full rounded-md bg-yellow-500 px-4 py-2 text-sm font-medium text-white hover:bg-yellow-600 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {request.isPending ? "Encaminhando…" : t.requestId ? "Encaminhar nova solicitação" : "Solicitar parecer jurídico"}
          </button>
        </>
      )}
      {request.isError && <p className="text-xs text-red-600 dark:text-red-400">{request.error.message}</p>}
      <ExternalLegalOpinionCard target={{ kind: "direct", workspaceId }} readOnly={readOnly} />
    </div>
  );
}
