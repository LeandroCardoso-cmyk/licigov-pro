import { trpc } from "../../lib/trpc";
import { domainLabel, stageLabel, CONCLUSION_LABELS, STAGE_CLASSES, REQUEST_TYPE_LABELS, formatDate } from "./labels";

/**
 * Acompanhamento de quem PEDIU o parecer (qualquer origem, inclusive avulso): situação e, depois de devolvido, a conclusão e o acesso ao texto
 * assinado. Só leitura; a conclusão vem do servidor apenas quando a origem do parecer é comprovada.
 */
export default function MyOpinionRequests({ onOpenWorkspace }: { onOpenWorkspace?: (workspaceId: string) => void }) {
  const { data, isLoading, error } = trpc.legalOpinionWorkspace.listMyRequests.useQuery({});
  const requests = data ?? [];
  if (!isLoading && !error && requests.length === 0) return null;
  return (
    <section className="rounded-lg border border-border bg-card" data-testid="my-opinion-requests">
      <div className="border-b border-border px-4 py-3"><h3 className="text-sm font-semibold text-foreground">Pareceres que você pediu</h3></div>
      {error ? <p role="alert" className="p-4 text-xs text-red-700 dark:text-red-300">{error.message}</p>
        : isLoading ? <div className="p-4"><div className="h-14 animate-pulse rounded-md bg-muted" /></div> : (
          <ul className="divide-y divide-border">
            {requests.map((r) => {
              const stage = r.stage ?? "INBOX";
              return (
                <li key={r.id} className="space-y-1 px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-foreground">{r.title}</p>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium ring-1 ring-inset ${STAGE_CLASSES[stage] ?? STAGE_CLASSES.INBOX}`}>{r.stage ? stageLabel(r.stage) : "Aguardando recebimento"}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{domainLabel(r.sourceDomain)} · {REQUEST_TYPE_LABELS[r.requestType] ?? r.requestType} · pedido em {formatDate(r.createdAt)}</p>
                  {r.conclusion && (
                    <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground">
                      <span>Conclusão: {CONCLUSION_LABELS[r.conclusion] ?? r.conclusion}{r.signedAt ? ` · assinado em ${formatDate(r.signedAt)}` : ""}</span>
                      {r.workspaceId && <button type="button" className="font-medium text-primary underline" onClick={() => onOpenWorkspace?.(r.workspaceId!)}>Ver parecer</button>}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );
}
