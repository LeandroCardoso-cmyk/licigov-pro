import React from "react";
import { toast } from "sonner";
import { trpc } from "../../lib/trpc";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  MODE_LABEL, availableModes, exportErrorMessage, formatsFor, pendingSummary, revisionLabel, shortHash,
  type SnapshotFormat, type SnapshotMode,
} from "@/lib/draftSnapshotExportView";
import { snapshotExportNote } from "@/lib/documentWorkbench";
import { useSubjectScope } from "./contractingSubjectScope";
import { useProcessCurrency } from "./useDocumentCurrency";

/**
 * DOC-EXCELLENCE-01 (Frente A) — exportação EXATA de uma minuta: o servidor público escolhe a revisão (atual ou histórica), o modo
 * (individual, consolidado com anexos, pacote ZIP) e o formato. A tela envia de volta o pin exato recebido; nunca "a última".
 * Exportar não emite, não recompõe e não cria versão.
 */
/** Download por âncora (não depende de pop-up): mesma entrega de `useJourneyExport`. */
function startDownload(url: string, fileName: string): void {
  const a = document.createElement("a");
  a.href = url; a.download = fileName; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
}

export default function DraftSnapshotExportDialog({
  processId, kind, open, onOpenChange, subject,
}: {
  processId: string; kind: "dfd" | "etp" | "tr" | "projeto_basico" | "edital" | "instrucao_direta" | "pesquisa_precos" | "contrato" | "rescisao" | "aditivo" | "apostilamento"; open: boolean; onOpenChange: (open: boolean) => void;
  /** HOM-MODEL-JOURNEY-01 — minuta EXATA do sujeito (ex.: `contract:<id>`) quando o tipo admite várias minutas no processo. */
  subject?: string;
}) {
  // DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — o sujeito tipado é declarado ao servidor (Licitação: payload inalterado; Direta: `subjectKind`).
  const scoped = useSubjectScope();
  const targets = trpc.procurementProcess.draftExportTargets.useQuery(scoped({ processId }), { enabled: open && !!processId, retry: false });
  const target = targets.data?.targets.find((t) => t.kind === kind && (subject === undefined || ("subject" in t && t.subject === subject)));
  const [revision, setRevision] = React.useState<number | null>(null);
  const [mode, setMode] = React.useState<SnapshotMode>("INDIVIDUAL");
  const [format, setFormat] = React.useState<SnapshotFormat>("pdf");
  const [result, setResult] = React.useState<{ text: string; pending: string | null; url: string; fileName: string } | null>(null);

  const selected = target?.revisions.find((r) => r.revision === (revision ?? target.currentRevision));
  // LICIGOV-FAST-DOC-JOURNEY-01 — situação da minuta ANTES de baixar (só a jornada da Licitação tem esta leitura).
  const licitacao = !("subjectKind" in scoped({ processId }));
  const currency = useProcessCurrency(processId, open && licitacao).documents?.find((c) => c.kind === kind);
  const exportNote = selected && target?.currentRevision != null ? snapshotExportNote(selected.revision, target.currentRevision, currency) : null;
  const modes = availableModes(selected);
  React.useEffect(() => { if (modes.length && !modes.includes(mode)) setMode(modes[0]); }, [modes, mode]);

  const exportSnapshot = trpc.procurementProcess.exportDraftSnapshot.useMutation({
    onSuccess: (r) => {
      setResult({
        text: `Revisão ${r.revision}${r.revision !== r.currentRevision ? ` (histórica; atual: ${r.currentRevision})` : ""} exportada. Identificação do conteúdo: ${r.packageContentId}.`,
        pending: pendingSummary(r.completeness, r.pendingDependencies),
        url: r.url, fileName: r.fileName,
      });
      // RELEASE-READINESS-01 (C) — o arquivo chega DEPOIS da renderização: `window.open` fora do gesto do clique é barrado pelo bloqueador de
      // pop-ups (o recibo aparecia, o arquivo não). Entrega por download (URL assinada com Content-Disposition: attachment), o mesmo padrão
      // da exportação da etapa; o link "Baixar o arquivo" abaixo fica como entrega por clique, caso o navegador recuse o download automático.
      startDownload(r.url, r.fileName);
    },
    onError: (e) => {
      toast.error(exportErrorMessage(e.message));
      if (e.message.startsWith("SNAPSHOT_PIN_MISMATCH") || e.message.startsWith("SNAPSHOT_REVISION_NOT_FOUND")) void targets.refetch();
    },
  });

  const submit = () => {
    if (!target || !selected) return;
    setResult(null);
    exportSnapshot.mutate(scoped({
      processId, kind, mode, formats: formatsFor(mode, format),
      pin: { documentId: target.documentId, revision: selected.revision, contentHash: selected.contentHash },
    }));
  };

  const field = "w-full rounded-md border border-input bg-background px-2 py-1 text-sm";
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setResult(null); setRevision(null); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Exportar minuta exata</DialogTitle>
          <DialogDescription>
            MINUTA — NÃO EMITIDA OFICIALMENTE. O arquivo reproduz exatamente a revisão escolhida (sem recompor, sem IA, sem nova versão).
          </DialogDescription>
        </DialogHeader>
        {targets.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando revisões…</p>
        ) : !target ? (
          <p className="text-sm text-muted-foreground">Não há minuta deste documento neste processo.</p>
        ) : target.currentRevision === null ? (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            O histórico desta minuta não é verificável; nenhuma revisão é atribuída por presunção. Use a exportação do documento atual.
          </p>
        ) : (
          <div className="space-y-3 text-sm">
            <label className="block">
              <span className="mb-1 block font-medium">Revisão</span>
              <select className={field} value={selected?.revision ?? ""} onChange={(e) => setRevision(Number(e.target.value))}>
                {target.revisions.map((r) => (
                  <option key={r.revision} value={r.revision} disabled={!r.contentAvailable}>
                    {revisionLabel(r)}{r.contentAvailable ? "" : " — conteúdo não preservado"}
                  </option>
                ))}
              </select>
              {selected && (
                <span className="mt-1 block text-xs text-muted-foreground">
                  Controle de integridade: {shortHash(selected.contentHash)}
                  {selected.changedAfterComposition ? " · alterada depois da composição pelo modelo" : ""}
                </span>
              )}
            </label>
            {exportNote && <p role="status" data-testid="snapshot-currency-note" className="rounded-md border border-amber-500/60 bg-amber-500/10 p-2 text-xs">{exportNote}</p>}
            <label className="block">
              <span className="mb-1 block font-medium">O que exportar</span>
              <select className={field} value={mode} onChange={(e) => setMode(e.target.value as SnapshotMode)}>
                {modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
              </select>
            </label>
            {mode !== "ZIP" && (
              <label className="block">
                <span className="mb-1 block font-medium">Formato</span>
                <select className={field} value={format} onChange={(e) => setFormat(e.target.value as SnapshotFormat)}>
                  <option value="pdf">PDF</option>
                  <option value="docx">DOCX (Word)</option>
                </select>
              </label>
            )}
            {mode === "ZIP" && <p className="text-xs text-muted-foreground">O pacote traz PDF e DOCX, o manifesto de integridade e um LEIA-ME com o que está completo ou pendente.</p>}
            {result && (
              <div className="rounded-md border border-border bg-muted/40 p-2 text-xs">
                <p>{result.text}</p>
                {result.pending && <p className="mt-1 text-amber-700 dark:text-amber-300">{result.pending}</p>}
                <a href={result.url} download={result.fileName} rel="noopener" className="mt-1 inline-block font-medium text-primary underline" data-testid="draft-snapshot-download">
                  Baixar o arquivo ({result.fileName})
                </a>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <button
            type="button"
            onClick={submit}
            disabled={!selected || !selected.contentAvailable || exportSnapshot.isPending}
            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground"
          >
            {exportSnapshot.isPending ? "Exportando…" : "Exportar"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
