import { useState } from "react";
import { trpc } from "../../lib/trpc";
import { formatDateTimeBR } from "../../lib/processDocumentStatus";

/**
 * INTEGRATION-FINAL-02 — Parecer jurídico do documento emitido (processo licitatório).
 *
 * Pede o parecer sobre a emissão oficial VIGENTE deste documento (o servidor fixa documento, versão e hash — nada é digitado) e acompanha o
 * parecer: versão examinada × versão vigente (referência obsoleta é sinalizada e preservada). Não elabora parecer, não aprova e não decide:
 * quem responde é o procurador designado no módulo Parecer Jurídico. Sem o módulo no órgão, o pedido interno some; o parecer externo
 * segue o seu próprio registro (não é condição de elaboração do documento).
 */
const CONCLUSION: Record<string, string> = { favoravel: "favorável", desfavoravel: "desfavorável", com_ressalvas: "favorável com ressalvas", parcialmente_favoravel: "parcialmente favorável" };
const BIND_CLASS: Record<string, string> = {
  corresponde: "text-green-700 dark:text-green-300", outra_versao: "text-amber-700 dark:text-amber-300", sem_vinculo: "text-amber-700 dark:text-amber-300",
};

export default function ProcessLegalOpinionPanel({ processId, kind, kindLabel }: { processId: string; kind: "dfd" | "etp" | "tr" | "projeto_basico" | "edital"; kindLabel: string }) {
  const utils = trpc.useUtils();
  const tracking = trpc.procurementProcess.legalOpinionTracking.useQuery({ processId }, { enabled: processId.trim().length > 0 });
  const legalModule = trpc.businessDomain.getDomainStatus.useQuery({ code: "parecer_juridico" });
  const internalAvailable = legalModule.data ? legalModule.data.licensed : true;
  const [purpose, setPurpose] = useState("");
  const request = trpc.procurementProcess.requestLegalOpinion.useMutation({
    onSuccess: () => { setPurpose(""); void utils.procurementProcess.legalOpinionTracking.invalidate({ processId }); },
  });
  const emitted = tracking.data?.determinants.find((d) => d.kind === kind) ?? null;
  const mine = (tracking.data?.requests ?? []).filter((r) => r.kind === kind);
  const active = mine.find((r) => ["NEW", "PENDING", "RECEIVED", "IN_PROGRESS", "WAITING_INFORMATION"].includes(r.status));
  const satisfied = mine.find((r) => r.current);

  if (!emitted) return null;
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-4" data-testid="process-legal-opinion">
      <h3 className="text-sm font-semibold text-foreground">Parecer jurídico — {kindLabel}</h3>
      <p className="text-xs text-muted-foreground">
        O parecer examina a versão emitida {emitted.version} deste documento. Se o documento for emitido de novo, o parecer anterior fica no histórico como referência obsoleta.
      </p>
      {mine.length > 0 && (
        <ul className="space-y-1 text-xs">
          {mine.map((r) => (
            <li key={r.requestId} className="rounded-md border border-border px-2 py-1.5" data-testid="process-legal-opinion-row">
              <span className="font-medium text-foreground">Solicitado em {formatDateTimeBR(r.requestedAt)}</span>
              <span className="text-muted-foreground"> — situação: {r.status}{r.documentVersion ? `; versão examinada ${r.documentVersion}` : ""}{r.conclusion ? `; conclusão: ${CONCLUSION[r.conclusion] ?? r.conclusion}` : ""}</span>
              <span className={`block ${BIND_CLASS[r.binding]}`}>{r.bindingLabel}{r.governed ? "" : " (ainda sem parecer assinado)"}</span>
            </li>
          ))}
        </ul>
      )}
      {internalAvailable && !active && !satisfied && (
        <div className="space-y-2">
          <label className="block text-xs text-muted-foreground">Finalidade/observações (opcional)
            <textarea className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
          </label>
          <button type="button" disabled={request.isPending} className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:pointer-events-none disabled:text-muted-foreground"
            onClick={() => request.mutate({ processId, determinantKind: kind, purpose: purpose.trim() || undefined })}>
            Solicitar parecer sobre a versão emitida
          </button>
        </div>
      )}
      {active && <p className="text-xs text-muted-foreground">Há solicitação em andamento para esta versão; acompanhe no módulo Parecer Jurídico.</p>}
      {request.isError && <p className="text-xs text-red-600 dark:text-red-400">{request.error.message}</p>}
    </div>
  );
}
