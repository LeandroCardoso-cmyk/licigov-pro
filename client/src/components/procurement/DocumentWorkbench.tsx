import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { SHORT_LABEL, STAGE_OF, currencyChip, openRowsOf, type DocumentCurrencyView, type WorkbenchKind, type WorkbenchStage } from "@/lib/documentWorkbench";
import DocumentCurrencyAlert, { type MinutaUpdate } from "./DocumentCurrencyAlert";
import DocumentPendingRail from "./DocumentPendingRail";
import type { ProcessReviewData, ReviewRowView } from "./ProcessReviewPanel";
import { useProcessCurrency } from "./useDocumentCurrency";

/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — mesa de trabalho da minuta, a mesma nas cinco jornadas (DFD, Pesquisa de Preços, ETP, TR e Edital): situação, versão e atualidade
 * no topo; a MINUTA no centro; as pendências dela ao lado; dados e demais ferramentas abaixo, sob demanda. É só organização da tela: conteúdo, recomposição,
 * registro, permissões e emissão continuam nos serviços e componentes canônicos que já existiam.
 */
const TONE = { ok: "bg-green-500/10 text-green-800 dark:text-green-300", warn: "bg-amber-500/15 text-amber-800 dark:text-amber-200", neutral: "bg-muted text-muted-foreground" } as const;
const CHIP = "rounded-full px-2.5 py-0.5 text-xs font-medium";

export function WorkbenchHeader({ title, basis, status, currency }: { title: string; basis?: string; status?: string | null; currency: DocumentCurrencyView | null }) {
  const chip = currencyChip(currency);
  return (
    <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      {status && <span className={`${CHIP} bg-primary/10 text-primary`}>{status}</span>}
      {currency?.revision != null && <span className={`${CHIP} ${TONE.neutral}`}>Versão {currency.revision}</span>}
      {chip && <span data-testid="currency-chip" data-state={currency!.state} title={currency!.reason ?? undefined} className={`${CHIP} ${TONE[chip.tone]}`}>{chip.label}</span>}
      {basis && <p className="text-sm text-muted-foreground">{basis}</p>}
    </header>
  );
}

export interface DocumentWorkbenchProps {
  readonly kind: WorkbenchKind; readonly processId: string;
  readonly title: string; readonly basis?: string; readonly status?: string | null;
  /** Hash da minuta vigente (`null` ⇒ ainda não há minuta): quando muda, atualidade e pendências são relidas. */
  readonly draftHash: string | null;
  readonly update: MinutaUpdate | null;
  /** Bloqueios, confirmações e resultado das ações: sempre visíveis. */
  readonly alerts?: React.ReactNode;
  readonly minuta: React.ReactNode;
  readonly railTop?: React.ReactNode;
  readonly editorFor?: (row: ReviewRowView) => React.ReactNode | null;
  readonly onOpenDetails?: (row: ReviewRowView) => void;
  readonly onOpenStage?: (s: WorkbenchStage) => void;
  readonly children?: React.ReactNode;
}

export default function DocumentWorkbench(p: DocumentWorkbenchProps) {
  const { kind, processId, draftHash } = p;
  const utils = trpc.useUtils();
  const role = useOrgRole();
  const canKeep = role.hasInstitutionalRole("manager");
  const currencyQuery = useProcessCurrency(processId);
  const currency = currencyQuery.documents?.find((c) => c.kind === kind) ?? null;
  const review = trpc.procurementProcess.processReview.useQuery({ processId }, { enabled: !!processId && !!draftHash, retry: false });
  const data = review.data as ProcessReviewData | null | undefined;
  const keep = trpc.institutionalTemplates.governed.keepAfterSourceChange.useMutation();
  const keepKey = React.useRef<string | null>(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const seen = React.useRef(draftHash);
  React.useEffect(() => {
    if (seen.current === draftHash) return;
    seen.current = draftHash;
    void utils.procurementProcess.documentCurrency.invalidate({ processId });
    void utils.procurementProcess.processReview.invalidate({ processId });
  }, [draftHash, processId]);

  const doKeep = async (row: ReviewRowView) => {
    if (!data || !row.action?.catalogVersion) return;
    setNotice(null);
    try {
      await keep.mutateAsync({ processId, catalogVersion: row.action.catalogVersion, names: [row.key], confirm: true, expectedRevision: data.processRecordRevision, idempotencyKey: (keepKey.current ??= crypto.randomUUID()) });
      keepKey.current = null;
      setNotice({ kind: "ok", text: `${row.label}: valor mantido e conferência registrada.` });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) keepKey.current = null;
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível registrar a conferência." });
    }
    await utils.procurementProcess.processReview.invalidate({ processId });
  };

  const rows = openRowsOf(data, kind);
  const self = data?.documents.find((d) => d.kind === kind);
  const occurrences = rows.reduce((n, r) => n + (r.documents.find((d) => d.kind === kind)?.occurrences ?? 0), 0);
  return (
    <div className="mx-auto max-w-[100rem] space-y-3 px-4 py-4 sm:px-6" data-testid={`workbench-${kind}`}>
      <WorkbenchHeader title={p.title} basis={p.basis} status={p.status} currency={currency} />
      <DocumentCurrencyAlert canAuthor={role.hasRole("operator")} currency={currency} update={p.update} onOpenStage={p.onOpenStage} />
      {currencyQuery.error && draftHash && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">Não foi possível conferir agora se as fontes desta minuta mudaram. Recarregue a página antes de usá-la.</p>}
      {p.alerts}
      {draftHash ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div data-minuta-body={kind} className="min-w-0">{p.minuta}</div>
          <aside aria-label="Pendências da minuta" className="space-y-3 rounded-xl border border-border bg-card p-4 lg:max-h-[82vh] lg:overflow-y-auto">
            {p.railTop}
            <div>
              <h2 className="text-sm font-semibold text-foreground">Pendências desta minuta</h2>
              {data && rows.length > 0 && <p className="text-xs text-muted-foreground" data-testid="pending-rail-summary">{rows.length === 1 ? "1 informação" : `${rows.length} informações`} em {occurrences === 1 ? "1 trecho" : `${occurrences} trechos`}.</p>}
            </div>
            {review.isLoading && <p role="status" className="text-xs text-muted-foreground">Lendo as pendências…</p>}
            {review.error && <p role="alert" className="text-xs text-destructive">{plainMessage(review.error.message) ?? "Não foi possível ler as pendências."}</p>}
            {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-destructive" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
            {data && self?.status === "INDISPONIVEL" ? <p className="text-xs text-amber-800 dark:text-amber-200">{self.reason}</p>
              : data && <DocumentPendingRail kind={kind} rows={rows} editorFor={p.editorFor} onOpenStage={p.onOpenStage} onOpenDetails={p.onOpenDetails} canKeep={canKeep} keeping={keep.isPending} onKeep={(r) => void doKeep(r)} />}
            {!!currency?.notes?.length && (
              <section aria-label="Ao ler o texto" data-testid="reading-notes" className="space-y-1.5 border-t border-border pt-3">
                <h2 className="text-sm font-semibold text-foreground">Ao ler o texto</h2>
                <ul className="space-y-2">
                  {currency.notes.map((n) => (
                    <li key={n.text} data-code={n.code} className="text-xs text-muted-foreground">
                      {n.text}{n.excerpt && <span className="mt-0.5 block italic" title={n.excerpt}>“{n.excerpt.length > 110 ? `${n.excerpt.slice(0, 109)}…` : n.excerpt}”</span>}
                      {n.document && p.onOpenStage && <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={() => p.onOpenStage!(STAGE_OF[n.document!])}>Abrir {SHORT_LABEL[n.document]}</button>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {data === null && <p className="text-xs text-muted-foreground">Os modelos institucionais não estão disponíveis neste ambiente. Confira os trechos [REVISAR] no texto.</p>}
          </aside>
        </div>
      ) : null}
      {p.children}
    </div>
  );
}
