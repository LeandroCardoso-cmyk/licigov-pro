import { trpc } from "../../lib/trpc";
import { actorLabel, formatDateTimeBR } from "../../lib/processDocumentStatus";
import { sessionStatusLabel, type SessionHistoryView } from "../../lib/ingestionHistoryView";
import { useSubjectScope } from "./contractingSubjectScope";

/**
 * LICIGOV-FAST-DFD-FRONTEND-01 — arquivos originais do DFD que deram origem à minuta deste processo (importação concluída; histórico somente leitura existente). Mostra só o
 * que está registrado; o arquivo original não é alterado. O histórico não oferece o download do arquivo.
 */
export default function DfdSourceFiles({ processId }: { processId: string }) {
  const sx = useSubjectScope();
  const q = trpc.ingestion.listSessionHistory.useQuery(sx({ procurementProcessId: processId, limit: 50, offset: 0 }), { enabled: !!processId, retry: false });
  const files = ((q.data?.sessions ?? []) as SessionHistoryView[]).filter((s) => s.importType === "document_dfd" && s.promotion);
  if (files.length === 0) return null;
  return (
    <section aria-label="Documento original importado" data-testid="dfd-source-files" className="rounded-lg border border-border px-3 py-2 text-xs text-foreground">
      <h3 className="font-semibold">Documento original importado</h3>
      <ul className="mt-1 space-y-0.5">
        {files.map((s) => (
          <li key={s.id}>
            {s.sourceFileName} <span className="text-muted-foreground">— enviado em {formatDateTimeBR(s.createdAt)} por {actorLabel(s.uploadedBy.name, s.uploadedBy.userId)} · {sessionStatusLabel(s.status)}{s.checksumPrefix ? ` · sha256 ${s.checksumPrefix}…` : ""}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-muted-foreground">O arquivo recebido permanece preservado. A minuta é um documento separado.</p>
    </section>
  );
}
