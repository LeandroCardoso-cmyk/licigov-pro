import React from "react";
import { trpc } from "../../lib/trpc";
import { useSubjectScope } from "./contractingSubjectScope";
import { formatCentsBRL } from "@/lib/money";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import ItemSourceUpdateConfirm from "./ItemSourceUpdateConfirm";
import { ITEM_STATUS_LABELS, approveAction, outlierSummary, quoteCountText } from "./itemSourceUpdateView";
import { COMPLETENESS_CLASSES, COMPLETENESS_LABELS, emptyStateMessage, noPriceText, quantityDisplay } from "./itemIntelligenceView";
import { useOrgRole } from "@/_core/hooks/useOrgRole";

/**
 * ItemIntelligenceWorkspace — REAL (wired to tRPC). *** NÚCLEO DO DOMÍNIO ***
 *
 * UX: esta é a tela central da experiência. O trabalho NÃO é preencher itens —
 * é VALIDAR (aprovar/rejeitar) os Itens Inteligentes que o servidor já
 * enriqueceu com CATMAT sugerido, preço médio e recomendações. O servidor
 * sugere a classificação; a confirmação humana ocorre no painel do item.
 */

const ITEM_STATUS_CLASSES: Record<string, string> = {
  pendente: "bg-muted text-foreground",
  em_analise: "bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300",
  aprovado: "bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300",
  rejeitado: "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300",
};

export type ItemIntelligenceWorkspaceProps = {
  processId?: string;
  /** Abre o painel lateral de inteligência de um item específico. */
  onOpenItem?: (itemId: string) => void;
  /** Próximo passo depois da aprovação: preparar os Itens da contratação. */
  onOpenContractItems?: () => void;
};

export default function ItemIntelligenceWorkspace({
  processId = "",
  onOpenItem,
  onOpenContractItems,
}: ItemIntelligenceWorkspaceProps) {
  const sx = useSubjectScope();
  const utils = trpc.useUtils();
  const { data, isLoading, isError, isFetching, refetch } = trpc.procurementProcess.listItems.useQuery(
    sx({ processId }),
    { enabled: !!processId },
  );

  const invalidate = () => {
    if (processId) utils.procurementProcess.listItems.invalidate({ processId });
  };
  const approveItem = trpc.procurementProcess.approveItem.useMutation({
    onSuccess: invalidate,
  });
  const rejectItem = trpc.procurementProcess.rejectItem.useMutation({
    onSuccess: invalidate,
  });
  // PROMPT 11 / Frente E — ações de decisão só para quem pode decidir (o backend continua exigindo operator).
  const { hasRole, isLoading: roleLoading } = useOrgRole();
  const canOperate = !roleLoading && hasRole("operator");
  // PROMPT 11 / INT-001 — Itens da contratação sem análise são preparados AUTOMATICAMENTE (operador+), sem exigir
  // Pesquisa de Preços. Uma tentativa por processo/quantidade pendente; idempotente no servidor.
  const prepare = trpc.procurementProcess.prepareItemsForAnalysis.useMutation({ onSettled: invalidate });
  const pending = data?.pendingContractItems ?? 0;
  const attempted = React.useRef<string | null>(null);
  React.useEffect(() => {
    const key = `${processId}:${pending}`;
    if (!processId || !canOperate || pending <= 0 || prepare.isPending || attempted.current === key) return;
    attempted.current = key;
    prepare.mutate(sx({ processId }));
  }, [processId, canOperate, pending, prepare, sx]);
  // Hardening P0 — fonte alterada após decisão: aplicar as cotações novas é uma ação HUMANA explícita
  // (item decidido volta a "Em análise"); nunca acontece em silêncio.
  // R9 / SEM-052 — e nunca num clique: o botão só ABRE a confirmação (comparativo atual × proposto +
  // revogação declarada); a aplicação acontece em ItemSourceUpdateConfirm, com o token da prévia vista.
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);

  const items = data?.items ?? [];
  const approvedOutside = items.filter((i) => i.status === "aprovado" && !i.contractOrdinal).length;

  return (
    <div className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <h1 className="text-2xl font-semibold text-foreground">
          Itens Inteligentes
        </h1>
        <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
          Núcleo
        </span>
      </div>
      <p className="mb-6 text-sm text-muted-foreground">
        Analise a especificação técnica de cada item da contratação — com ou sem pesquisa de preços — e, quando houver
        cotações, revise-as. A classificação CATMAT/CATSER é uma sugestão: abra o item para pesquisar e confirmá-la.
        Aprovar o item não confirma automaticamente o catálogo.
      </p>

      {(approveItem.error || rejectItem.error) && (
        <p role="alert" className="mb-4 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          {domainErrorMessage(approveItem.error?.message || rejectItem.error?.message, "Não foi possível registrar a decisão.")}
        </p>
      )}

      {processId && <CatmatThresholdNotice />}

      {approvedOutside > 0 && onOpenContractItems && (
        <div role="status" data-testid="items-approved-next" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm text-foreground">
          <p className="min-w-0 flex-1">{approvedOutside === 1 ? "1 item aprovado ainda não está" : `${approvedOutside} itens aprovados ainda não estão`} nos Itens da contratação. O próximo passo é prepará-{approvedOutside === 1 ? "lo" : "los"} e confirmar a quantidade.</p>
          <button type="button" onClick={onOpenContractItems} className="rounded-lg border border-input px-3 py-2 text-sm font-medium hover:bg-accent">Abrir Itens da contratação</button>
        </div>
      )}

      {prepare.error && (
        <p role="alert" className="mb-4 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          {domainErrorMessage(prepare.error.message, "Não foi possível preparar os itens da contratação para análise.")}
          {" "}<button type="button" className="underline" onClick={() => { attempted.current = null; prepare.reset(); }}>Tentar novamente</button>
        </p>
      )}

      {!processId ? (
        <div className="rounded-xl border border-dashed border-input bg-card p-8 text-center text-muted-foreground">
          Selecione um processo para ver seus itens.
        </div>
      ) : isLoading ? (
        <div className="animate-pulse space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-muted" />
          ))}
        </div>
      ) : isError && !data ? (
        // Primeira carga falhou (sem itens em cache): estado de erro completo.
        <div role="alert" className="rounded-xl border border-destructive/40 p-5 text-sm text-destructive">
          <p>Não foi possível carregar os itens deste processo.</p>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="mt-2 underline disabled:no-underline disabled:opacity-60">Tentar novamente</button>
        </div>
      ) : (
        <>
          {/* Refetch falhou com itens válidos em cache: aviso NÃO bloqueante; a tabela anterior permanece. */}
          {isError && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
              <span>Não foi possível atualizar os dados agora. As informações abaixo são da última consulta bem-sucedida.</span>
              <button type="button" onClick={() => void refetch()} disabled={isFetching} className="underline disabled:no-underline disabled:opacity-60">Tentar novamente</button>
            </div>
          )}
          {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-input bg-card p-8 text-center text-muted-foreground">
          {emptyStateMessage({ pendingContractItems: pending, canOperate, preparing: prepare.isPending })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="bg-muted">
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">Nº</th>
                <th className="px-4 py-3">Descrição</th>
                <th className="px-4 py-3">Qtd.</th>
                <th className="px-4 py-3">Un.</th>
                <th className="px-4 py-3">Preço médio</th>
                <th className="px-4 py-3" title="Classificação só é oficial após a decisão registrada no item (Inteligência do Item).">CATMAT/CATSER</th>
                <th className="px-4 py-3">Status</th>
                {canOperate && <th className="px-4 py-3 text-right">Ações</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((it) => {
                // R9 / SEM-054 — mesma regra do servidor: fonte não vigente ⇒ "Aprovar" bloqueado com motivo.
                const approve = approveAction(it.sourceState, it.status, approveItem.isPending, true);
                const outliers = outlierSummary(it.priceOutliers);
                const confirming = confirmingId === it.id;
                return (
                  <React.Fragment key={it.id}>
                    <tr className="hover:bg-muted">
                      <td className="px-4 py-3 text-muted-foreground" title={it.contractOrdinal ? "Ordem nos Itens da contratação" : "Item só da Pesquisa de Preços"}>{it.contractOrdinal ?? "—"}</td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onOpenItem?.(it.id)}
                          className="text-left font-medium text-blue-700 dark:text-blue-300 hover:underline"
                        >
                          {it.description}
                        </button>
                        {it.specification && (
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <span data-testid="spec-completeness" className={`rounded-full px-2 py-0.5 text-xs font-medium ${COMPLETENESS_CLASSES[it.specification.completeness]}`}>
                              {COMPLETENESS_LABELS[it.specification.completeness]}
                            </span>
                            {it.specification.findings.length > 0 && (
                              <span className="text-xs text-muted-foreground" title={it.specification.findings.map((f) => `${f.message} ${f.suggestion}`).join("\n")}>
                                {it.specification.findings.length} ponto(s) de atenção — abra o item
                              </span>
                            )}
                          </div>
                        )}
                        {it.suspectedFragment && it.status !== "rejeitado" && (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-300" data-testid="suspected-fragment">
                            Não parece um item da contratação (texto administrativo ou sem cotação com preço) — confira; se for resíduo de importação, rejeite.
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-foreground" data-testid="planned-quantity" title={quantityDisplay(it).hint ?? undefined}>{quantityDisplay(it).text}</td>
                      <td className="px-4 py-3 text-foreground">{it.unit}</td>
                      <td className="px-4 py-3 text-foreground">
                        {/* R9 / SEM-054 — média em CENTAVOS (servidor) = preço que vira a referência canônica ao aprovar. */}
                        {noPriceText(it.quoteCount) ? (
                          <span data-testid="no-price" className="text-xs text-muted-foreground">{noPriceText(it.quoteCount)}</span>
                        ) : (
                          <span className="font-mono">{formatCentsBRL(it.averagePriceCents)}</span>
                        )}
                        {noPriceText(it.quoteCount) ? null : (it.fictitiousQuoteCount ?? 0) > 0 ? (
                          <div data-testid="fictitious-price" className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                            Valor demonstrativo (fonte fictícia) — não é referência oficial
                          </div>
                        ) : !approve.block && it.status !== "aprovado" && (
                          <div className="mt-1 text-xs text-muted-foreground">Referência canônica ao aprovar</div>
                        )}
                        {outliers.length > 0 && (
                          <div className="mt-1 text-xs text-orange-700 dark:text-orange-300">
                            <p className="font-medium">{outliers.length} cotação(ões) fora da curva (&gt;50% da média):</p>
                            <ul className="list-disc pl-4">
                              {outliers.map((o) => <li key={o}>{o}</li>)}
                            </ul>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-md bg-indigo-50 dark:bg-indigo-950 px-2 py-0.5 text-xs text-indigo-700 dark:text-indigo-300">
                          {it.suggestedCATMAT ?? "—"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            ITEM_STATUS_CLASSES[it.status] ??
                            "bg-muted text-foreground"
                          }`}
                        >
                          {ITEM_STATUS_LABELS[it.status] ?? it.status}
                        </span>
                        {it.sourceState === "source_changed" && (
                          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300" title={it.sourceStateReason ?? undefined}>
                            Fonte alterada
                          </span>
                        )}
                        {it.sourceState === "review_required" && (
                          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            Identidade a revisar
                          </span>
                        )}
                        {it.specificationDivergence && (
                          <div className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid="specification-divergence">
                            A especificação do item da contratação mudou depois da análise. Ao aprovar, você aprova a especificação atual:{" "}
                            <span className="font-medium">{it.specificationDivergence.currentDescription}</span> ({it.specificationDivergence.currentUnit}).
                          </div>
                        )}
                        {(it.quoteCount ?? 0) > 0 && <div className="mt-1 text-xs text-muted-foreground">{quoteCountText(it.quoteCount, it.fictitiousQuoteCount)}</div>}
                      </td>
                      {canOperate && <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          {it.sourceState === "source_changed" && (
                            <button
                              type="button"
                              onClick={() => setConfirmingId(confirming ? null : it.id)}
                              aria-expanded={confirming}
                              aria-controls={`source-update-${it.id}`}
                              className="rounded-md border border-amber-400 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                            >
                              Aplicar cotações atualizadas{it.pendingQuoteCount != null ? ` (${it.pendingQuoteCount})` : ""}
                            </button>
                          )}
                          <button
                            type="button"
                            // PROMPT 15 — especificação do item da contratação mudou depois da análise: a aprovação recai sobre a
                            // especificação ATUAL exibida acima (o digest prova qual texto foi visto; divergência nova ⇒ recusa).
                            onClick={() => approveItem.mutate(it.specificationDivergence ? { itemId: it.id, acknowledgedSpecificationDigest: it.specificationDivergence.digest } : { itemId: it.id })}
                            disabled={approve.disabled}
                            title={approve.block?.reason}
                            className="rounded-md bg-green-600 px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-green-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                          >
                            {approve.label}
                          </button>
                          <button
                            type="button"
                            onClick={() => rejectItem.mutate({ itemId: it.id })}
                            disabled={rejectItem.isPending}
                            className="rounded-md border border-red-300 px-3 py-1 text-xs font-medium text-destructive hover:bg-red-50 dark:hover:bg-red-950 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                          >
                            Rejeitar
                          </button>
                        </div>
                        {approve.block && (
                          <p className="mt-1 max-w-xs text-right text-xs text-amber-800 dark:text-amber-300" data-testid="approve-blocked-reason">
                            Aprovação bloqueada: {approve.block.reason}
                          </p>
                        )}
                      </td>}
                    </tr>
                    {confirming && (
                      <tr id={`source-update-${it.id}`}>
                        <td colSpan={canOperate ? 8 : 7} className="px-4 pb-4">
                          <ItemSourceUpdateConfirm itemId={it.id} onClose={() => setConfirmingId(null)} onApplied={invalidate} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
          )}
        </>
      )}
    </div>
  );
}

/** O limiar é parâmetro do órgão (Perfil de Licitações). Aqui só aparece quando falta, com o caminho para resolver. */
function CatmatThresholdNotice() {
  const q = trpc.itemIntelligence.getCATMATThreshold.useQuery(undefined, { refetchOnWindowFocus: false });
  const canConfigure = useOrgRole().hasRole("manager");
  if (!q.data || q.data.configured) return null;
  return (
    <p role="status" data-testid="catmat-threshold-missing" className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
      A confirmação de códigos CATMAT/CATSER está indisponível porque o órgão ainda não definiu o limiar de sugestão. A análise e a aprovação dos itens seguem normalmente.{" "}
      {canConfigure ? <a className="underline" href="/perfil-licitacoes?secao=parametros">Definir no Perfil de Licitações</a> : "A definição cabe a um gestor, no Perfil de Licitações."}
    </p>
  );
}
