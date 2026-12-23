import React from "react";
import { trpc } from "../../lib/trpc";
import { formatDate, STAGE_LABELS } from "./labels";
import OfficialDocumentPanel from "../documents/OfficialDocumentPanel";
import {
  PUBLISH_BUTTON_LABEL, PUBLISH_BUTTON_PENDING, PUBLISH_EFFECT_NOTE, PUBLICATIONS_EMPTY_HINT, publishSuccessMessage,
} from "./publicationCopy";

/**
 * PublicationWorkspace — REAL (tRPC).
 *
 * Geração das publicações conforme modalidade e procedimento (Document Engine
 * reutilizado): aviso, termo de ratificação e, no presencial, instruções e cronograma.
 * R9 / SEM-064 — o extrato de contrato só é gerado sob pedido e a partir de contrato REGISTRADO vinculado
 * (sem contrato, o servidor recusa e nada é gerado).
 */

export interface PublicationWorkspaceProps {
  workspaceId: string;
  /** `unbacked` (SEM-064): extrato gerado antes da correção, sem contrato registrado que o sustente. */
  publications?: Array<{ id: string; kind: string; title: string; createdAt: string; unbacked?: boolean }>;
  /** PROMPT 13 / Frente G — publicar é ato de manager+ (o backend exige ainda membership real). */
  canPublish?: boolean;
  /** C3 — contratos registrados desta contratação (escolha do extrato quando houver mais de um). */
  linkedContracts?: Array<{ id: string; contractNumber: string; status: string }>;
}

const KIND_LABELS: Record<string, string> = {
  aviso: "Aviso", ratificacao: "Termo de Ratificação", extrato_contrato: "Extrato de Contrato",
  instrucoes: "Instruções", cronograma: "Cronograma",
};

export default function PublicationWorkspace({ workspaceId, publications = [], canPublish = true, linkedContracts = [] }: PublicationWorkspaceProps) {
  const [extractContractId, setExtractContractId] = React.useState("");
  const registered = linkedContracts.filter((c) => c.status !== "minuta" && c.contractNumber.trim() !== "");
  const utils = trpc.useUtils();
  const [includeExtract, setIncludeExtract] = React.useState(false);
  const publish = trpc.directProcurement.publish.useMutation({
    onSuccess: () => void utils.directProcurement.loadProcess.invalidate({ workspaceId }),
  });

  const publicity = trpc.directProcurement.getPublicity.useQuery({ workspaceId });
  const [pub, setPub] = React.useState({ authorityName: "", authorityRole: "", reference: "", publishedOn: "" });
  const recordPublicity = trpc.directProcurement.recordPublicity.useMutation({
    onSuccess: () => { void utils.directProcurement.getPublicity.invalidate({ workspaceId }); void utils.directProcurement.loadProcess.invalidate({ workspaceId }); },
  });
  const current = publicity.data?.current ?? null;
  const pubReady = pub.authorityName.trim() && pub.authorityRole.trim() && pub.reference.trim().length >= 5 && pub.publishedOn;
  const INPUT = "w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground";

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Publicação</h3>
        {canPublish && <button type="button" onClick={() => publish.mutate({ workspaceId, includeContractExtract: includeExtract, ...(includeExtract && extractContractId ? { contractId: extractContractId } : {}) })} disabled={publish.isPending}
          className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {publish.isPending ? PUBLISH_BUTTON_PENDING : PUBLISH_BUTTON_LABEL}
        </button>}
      </div>

      <p className="text-xs text-muted-foreground">{PUBLISH_EFFECT_NOTE}</p>
      {canPublish && <label className="flex items-start gap-2 text-xs text-foreground">
        <input type="checkbox" checked={includeExtract} onChange={(e) => setIncludeExtract(e.target.checked)} className="mt-0.5" />
        Incluir o extrato do contrato (exige contrato registrado e vinculado a esta contratação; sem contrato nada é gerado).
      </label>}

      {canPublish && includeExtract && registered.length > 1 && (
        <label className="block text-xs text-foreground">Contrato do extrato
          <select className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs" value={extractContractId} onChange={(e) => setExtractContractId(e.target.value)}>
            <option value="">— escolha o contrato —</option>
            {registered.map((c) => <option key={c.id} value={c.id}>{c.contractNumber}</option>)}
          </select>
        </label>
      )}

      {publish.isError && <p className="text-xs text-red-600 dark:text-red-400">{publish.error.message}</p>}
      {publish.isSuccess && <p role="status" className="text-xs text-muted-foreground">{publishSuccessMessage(publish.data.publications.length, STAGE_LABELS[publish.data.stage] ?? publish.data.stage)}</p>}

      {publications.length === 0 ? (
        <p className="text-xs text-muted-foreground">{PUBLICATIONS_EMPTY_HINT}</p>
      ) : (
        <ul className="space-y-2">
          {publications.map((p) => (
            <li key={p.id} className="flex items-center justify-between rounded-md border border-border bg-muted px-3 py-2">
              <div>
                <p className="text-sm font-medium text-foreground">{p.title}</p>
                <p className="text-xs text-muted-foreground">{KIND_LABELS[p.kind] ?? p.kind}</p>
                {p.unbacked && <p className="text-xs text-red-600 dark:text-red-400">Sem contrato registrado que o sustente — não utilizar como extrato.</p>}
              </div>
              <span className="text-[11px] text-muted-foreground">{formatDate(p.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2 rounded-md border border-border p-3" data-testid="direct-publicity">
        <p className="text-xs font-medium text-foreground">Divulgação declarada</p>
        <p className="text-[11px] text-muted-foreground">
          Gerar os documentos não equivale a divulgar. Registre aqui a divulgação feita no PNCP (ou no meio oficial): o sistema não publica nem consulta o portal; o registro é declarado por quem o faz.
        </p>
        {current
          ? <p className="text-[11px] text-foreground" role="status">Registrada: {current.basisReference} — em {current.decidedAt} (declarada por {current.decidedByName}, {current.decidedByRole}; não verificada no portal).</p>
          : <p className="text-[11px] text-muted-foreground">Nenhuma divulgação registrada.</p>}
        {canPublish && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-muted-foreground">Nº de controle ou endereço da divulgação<input className={INPUT} value={pub.reference} onChange={(e) => setPub({ ...pub, reference: e.target.value })} /></label>
            <label className="text-[11px] text-muted-foreground">Data da divulgação<input type="date" className={INPUT} value={pub.publishedOn} onChange={(e) => setPub({ ...pub, publishedOn: e.target.value })} /></label>
            <label className="text-[11px] text-muted-foreground">Quem divulgou (nome)<input className={INPUT} value={pub.authorityName} onChange={(e) => setPub({ ...pub, authorityName: e.target.value })} /></label>
            <label className="text-[11px] text-muted-foreground">Cargo/função<input className={INPUT} value={pub.authorityRole} onChange={(e) => setPub({ ...pub, authorityRole: e.target.value })} /></label>
            <button type="button" className="col-span-2 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
              disabled={recordPublicity.isPending || !pubReady || publicity.isLoading}
              onClick={() => recordPublicity.mutate({ workspaceId, ...pub, expectedRevision: publicity.data?.currentRevision ?? 0, idempotencyKey: `dpub-${workspaceId}-${(publicity.data?.currentRevision ?? 0) + 1}-${pub.reference.trim()}-${pub.publishedOn}`.slice(0, 128) })}>
              Registrar divulgação
            </button>
          </div>
        )}
        {recordPublicity.isError && <p className="text-xs text-red-600 dark:text-red-400">{recordPublicity.error.message}</p>}
      </div>

      {/* PR B.1 — documentos oficiais persistidos (justificativa/ratificação/extrato/
          aviso) com Baixar DOCX/PDF + Imprimir institucional. LEITURA apenas — não
          dispara `publish`/geração. */}
      <OfficialDocumentPanel businessDomain="contratacao_direta" origin={workspaceId} title="Documentos Oficiais (DOCX/PDF)" />
    </div>
  );
}
