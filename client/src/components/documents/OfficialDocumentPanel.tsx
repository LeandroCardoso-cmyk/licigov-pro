import React from "react";
import { toast } from "sonner";
import { trpc } from "../../lib/trpc";
import DocumentMarkdownView from "./DocumentMarkdownView";
import { emissionOrdinalLabel } from "../../lib/processDocumentStatus";

/**
 * RC-3 / PR B.1 — OfficialDocumentPanel (experiência documental ÚNICA).
 *
 * Componente compartilhado por TODOS os Business Domains: lista os documentos
 * oficiais de uma origem (Document Engine) e oferece, idêntico em qualquer módulo:
 * Preview, Baixar DOCX, Baixar PDF e Imprimir — via o pipeline INSTITUCIONAL comum
 * (PR B.1): cabeçalho institucional, status/versão fiéis, sem artefatos Markdown,
 * nome de download legível. A impressão abre o PDF institucional (inline, sem chrome
 * da aplicação). Exportar é LEITURA — nunca altera status/versão. Tokens semânticos
 * (light/dark).
 */

export interface OfficialDocumentPanelProps {
  businessDomain: "processo_licitatorio" | "contratacao_direta" | "parecer_juridico" | "contratos";
  origin: string;
  title?: string;
  /**
   * C.4B.1 — dica de UI (display-only): quando definido (ex.: "emitido"), o painel oferece a
   * exportação oficial apenas para versões neste status; as demais (ex.: snapshot "gerado") ficam
   * visíveis sem botão de export. A GARANTIA é do backend: a policy de status é derivada no servidor
   * pelo businessDomain do documento (processo_licitatorio só exporta 'emitido'), independente do
   * cliente. Omitido → nenhuma dica de UI (demais domínios inalterados).
   */
  requireStatusForExport?: "emitido";
  /**
   * Homologação visual M8 (P1): restringe ao tipo de documento do contexto (ex.: a seção do ETP não lista DFD/TR/Edital).
   * Omitido → todos os tipos da origem (comportamento anterior).
   */
  documentType?: string;
  /** F2 — oferece "Edital completo" (com o TR oficial integral no Anexo I) nas versões emitidas do Edital. `origin` = processo. */
  consolidatedEdital?: boolean;
}

/** Status de exibição: "gerado"/"revisado" são snapshots TÉCNICOS do pipeline, não versões oficiais emitidas. */
const STATUS_LABEL: Record<string, string> = { gerado: "snapshot técnico (não emitido)", revisado: "snapshot técnico revisado (não emitido)", emitido: "emitido" };

const DOC_TYPE_LABELS: Record<string, string> = {
  dfd: "DFD", etp: "ETP", tr: "TR", projeto_basico: "Projeto Básico", edital: "Edital",
  justificativa_contratacao: "Justificativa da Contratação", justificativa_preco: "Justificativa do Preço",
  ratificacao: "Ratificação", aviso: "Aviso", extrato_contrato: "Extrato de Contrato",
  parecer_inicial: "Parecer Inicial", parecer_final: "Parecer Final", despacho: "Despacho",
  contrato: "Contrato", aditivo: "Termo Aditivo", apostilamento: "Apostilamento", rescisao: "Rescisão", outro: "Documento",
};

export default function OfficialDocumentPanel({ businessDomain, origin, title = "Documentos Oficiais", requireStatusForExport, documentType, consolidatedEdital = false }: OfficialDocumentPanelProps) {
  const enabled = origin.trim().length > 0;
  const { data, isLoading } = trpc.documentEngine.list.useQuery({ businessDomain, origin }, { enabled });
  const [previewId, setPreviewId] = React.useState<string>("");

  const exportDoc = trpc.documentEngine.exportInstitutional.useMutation({
    onSuccess: (res, vars) => {
      // SEM-043 — prova do artefato: hash sha256 dos bytes exportados (DOCX e PDF têm hashes distintos).
      toast.success(`Documento exportado. Hash do artefato: ${res.artifactHash.slice(0, 12)}…`, { description: `sha256:${res.artifactHash}` });
      if (vars.inline) {
        // Impressão / visualização: abre o PDF institucional numa nova aba (sem chrome da app).
        window.open(res.url, "_blank", "noopener,noreferrer");
      } else {
        const a = document.createElement("a");
        a.href = res.url; a.download = res.fileName; a.rel = "noopener";
        document.body.appendChild(a); a.click(); a.remove();
      }
    },
    onError: (e) => toast.error("Falha ao exportar: " + e.message),
  });
  // F2 — Edital completo (Edital emitido + TR oficial integral no Anexo I), montado no servidor a partir das versões fixadas.
  const exportFull = trpc.procurementProcess.exportConsolidatedEdital.useMutation({
    onSuccess: (res) => {
      toast.success(`Edital completo exportado. Hash do artefato: ${res.artifactHash.slice(0, 12)}…`, { description: `sha256:${res.artifactHash}` });
      const a = document.createElement("a");
      a.href = res.url; a.download = res.fileName; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    },
    onError: (e) => toast.error("Não foi possível gerar o Edital completo: " + e.message),
  });
  const busyFull = (documentId: string, format: "docx" | "pdf") =>
    exportFull.isPending && exportFull.variables?.documentId === documentId && exportFull.variables?.format === format;
  const preview = trpc.documentEngine.preview.useQuery({ documentId: previewId }, { enabled: previewId.length > 0 });

  const busy = (documentId: string, action: "docx" | "pdf" | "print") =>
    exportDoc.isPending &&
    exportDoc.variables?.documentId === documentId &&
    (action === "print"
      ? exportDoc.variables?.inline === true
      : exportDoc.variables?.format === action && !exportDoc.variables?.inline);

  const all = (data?.documents ?? []).filter((d) => !documentType || d.documentType === documentType);
  // Com a política de emissão (processo licitatório), a lista principal mostra SÓ versões emitidas; snapshots técnicos
  // ("gerado") ficam à parte, recolhidos — nunca sob o título de versões oficiais. Dados, versões e hashes inalterados.
  const documents = requireStatusForExport ? all.filter((d) => d.status === requireStatusForExport) : all;
  const technical = requireStatusForExport ? all.filter((d) => d.status !== requireStatusForExport) : [];
  // M8 P3.3 — versão emitida: "1ª emissão (rev. técnica v2)"; snapshot técnico: "snapshot técnico v1". Nada é renumerado.
  const versionText = (d: (typeof all)[number]) => {
    const ordinal = "emissionNumber" in d ? emissionOrdinalLabel((d as { emissionNumber?: number }).emissionNumber) : null;
    if (ordinal) return `${ordinal} (rev. técnica v${d.version})`;
    return businessDomain === "processo_licitatorio" && requireStatusForExport && d.status !== requireStatusForExport ? `snapshot técnico v${d.version}` : `v${d.version}`;
  };
  const renderList = (list: typeof all) => (
    <ul className="divide-y divide-border">
      {list.map((d) => (
        <li key={d.id} className="py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="line-clamp-1 text-sm font-medium text-foreground">{d.title}</p>
              <p className="text-xs text-muted-foreground">{DOC_TYPE_LABELS[d.documentType] ?? d.documentType} · {versionText(d)} · {requireStatusForExport ? (STATUS_LABEL[d.status] ?? d.status) : d.status}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" onClick={() => setPreviewId(previewId === d.id ? "" : d.id)} className={btn}>Preview</button>
              {requireStatusForExport && d.status !== requireStatusForExport ? (
                <span className="text-2xs text-muted-foreground">exportar só quando emitido</span>
              ) : (
                <>
                  {consolidatedEdital && d.documentType === "edital" && (
                    <>
                      <button type="button" title="Edital emitido com o Termo de Referência ou Projeto Básico oficial integral no Anexo I e os demais anexos" onClick={() => exportFull.mutate({ processId: origin, documentId: d.id, format: "docx" })} disabled={exportFull.isPending || exportDoc.isPending} className={`${btn} font-semibold`}>{busyFull(d.id, "docx") ? "…" : "Edital completo — DOCX"}</button>
                      <button type="button" title="Edital emitido com o Termo de Referência ou Projeto Básico oficial integral no Anexo I e os demais anexos" onClick={() => exportFull.mutate({ processId: origin, documentId: d.id, format: "pdf" })} disabled={exportFull.isPending || exportDoc.isPending} className={`${btn} font-semibold`}>{busyFull(d.id, "pdf") ? "…" : "Edital completo — PDF"}</button>
                      <span className="text-2xs text-muted-foreground">Só o Edital:</span>
                    </>
                  )}
                  <button type="button" onClick={() => exportDoc.mutate({ documentId: d.id, format: "docx" })} disabled={exportDoc.isPending} className={btn}>{busy(d.id, "docx") ? "…" : "DOCX"}</button>
                  <button type="button" onClick={() => exportDoc.mutate({ documentId: d.id, format: "pdf" })} disabled={exportDoc.isPending} className={btn}>{busy(d.id, "pdf") ? "…" : "PDF"}</button>
                  <button type="button" onClick={() => exportDoc.mutate({ documentId: d.id, format: "pdf", inline: true })} disabled={exportDoc.isPending} className={btn}>{busy(d.id, "print") ? "…" : "Imprimir"}</button>
                </>
              )}
            </div>
          </div>
          {previewId === d.id && (
            <div className="mt-2 rounded-md border border-border bg-muted/50 p-3">
              {preview.isLoading ? (
                <p className="text-xs text-muted-foreground">Carregando prévia…</p>
              ) : (
                <>
                  {/* Visualização formatada e somente leitura do conteúdo IMUTÁVEL da versão (nada é regravado). */}
                  <div className="max-h-[70vh] overflow-auto rounded-lg border border-border bg-card p-5 sm:p-8">
                    <DocumentMarkdownView content={preview.data?.document?.content ?? ""} ariaLabel={`Visualização de ${d.title}`} />
                  </div>
                  <details className="mt-2 text-2xs text-muted-foreground">
                    <summary className="cursor-pointer">Detalhes técnicos</summary>
                    replayHash: {preview.data?.document?.replayHash?.slice(0, 12)}… · template: {preview.data?.document?.template} · autor: {preview.data?.document?.author}
                  </details>
                </>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
  const btn = "rounded border border-input px-2 py-1 text-2xs font-medium text-foreground transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground";

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <span className="text-2xs text-muted-foreground">Pipeline único · DOCX + PDF · versionado</span>
      </div>

      {!enabled ? (
        <p className="text-xs text-muted-foreground">Selecione um item para ver seus documentos oficiais.</p>
      ) : isLoading ? (
        <div className="h-14 animate-pulse rounded-md bg-muted" />
      ) : documents.length === 0 ? (
        <p className="text-xs text-muted-foreground">{requireStatusForExport ? "Nenhuma versão emitida ainda." : "Nenhum documento oficial gerado ainda."}</p>
      ) : (
        renderList(documents)
      )}
      {technical.length > 0 && (
        <details className="rounded-md border border-dashed border-border px-3 py-2" data-testid="technical-snapshots">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            Versões técnicas (snapshots gerados na elaboração — não são versões oficiais emitidas) — {technical.length}
          </summary>
          {renderList(technical)}
        </details>
      )}
    </div>
  );
}
