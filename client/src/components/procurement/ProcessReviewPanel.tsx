import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import Disclosure from "./Disclosure";

/**
 * MINUTA-REUSE-01 (E) — revisão consolidada do processo: cada informação aparece uma vez, com valor, estado, origem, documentos afetados e onde resolver.
 * Leitura do servidor, sob demanda. Registrar continua nas telas que já fazem isso; aqui só se confirma a manutenção de um dado cujo documento de origem mudou.
 */
export type ReviewStage = "dfd" | "etp" | "price" | "tr" | "projeto_basico" | "edital";
type DocKind = "dfd" | "etp" | "pesquisa_precos" | "tr" | "projeto_basico" | "edital";
export interface ReviewRowView {
  readonly key: string; readonly label: string; readonly state: "TEXTO_DO_MODELO" | "RECUPERADO" | "SUGESTAO_IA" | "PENDENCIA"; readonly open: boolean;
  readonly value: string | null; readonly origin: string | null; readonly documents: readonly { readonly kind: DocKind; readonly occurrences: number }[];
  readonly action: { readonly kind: string; readonly where: string; readonly document?: DocKind; readonly catalogVersion?: string } | null;
}
export interface ProcessReviewData {
  readonly documents: readonly { readonly kind: DocKind; readonly label: string; readonly status: string; readonly occurrences: number; readonly reason?: string }[];
  readonly rows: readonly ReviewRowView[];
  readonly summary: { readonly information: number; readonly occurrences: number; readonly recovered: number };
  readonly processRecordRevision: number;
}

const DOC_LABEL: Readonly<Record<DocKind, string>> = { dfd: "DFD", etp: "ETP", pesquisa_precos: "Pesquisa de Preços", tr: "TR", projeto_basico: "Projeto Básico", edital: "Edital" };
const STAGE: Readonly<Record<DocKind, ReviewStage>> = { dfd: "dfd", etp: "etp", pesquisa_precos: "price", tr: "tr", projeto_basico: "projeto_basico", edital: "edital" };
export const STATE_LABEL: Readonly<Record<ReviewRowView["state"], string>> = {
  PENDENCIA: "Pendente", RECUPERADO: "Recuperado de outra fonte, a confirmar", SUGESTAO_IA: "Sugestão da IA, a conferir", TEXTO_DO_MODELO: "Texto do modelo, a conferir",
};
const STATUS_LABEL: Readonly<Record<string, string>> = { MINUTA: "minuta", PREVIA: "prévia, minuta ainda não elaborada", EMITIDO: "emitido, não muda", NAO_ELABORADO: "minuta ainda não elaborada", INDISPONIVEL: "sem leitura" };
const TONE: Readonly<Record<ReviewRowView["state"], string>> = {
  PENDENCIA: "text-amber-700 dark:text-amber-300", RECUPERADO: "text-emerald-700 dark:text-emerald-300", SUGESTAO_IA: "text-indigo-700 dark:text-indigo-300", TEXTO_DO_MODELO: "text-muted-foreground",
};
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const PAGE = 15;

function Row({ row, onOpenStage, canKeep, keeping, onKeep }: { row: ReviewRowView; onOpenStage?: (s: ReviewStage) => void; canKeep: boolean; keeping: boolean; onKeep: (row: ReviewRowView) => void }) {
  const a = row.action;
  return (
    <li data-information={row.key} data-state={row.state} className="space-y-1 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="font-medium text-foreground">{row.label}</p>
        {row.open && <p className={TONE[row.state]}>{STATE_LABEL[row.state]}</p>}
      </div>
      {row.value && <p className="text-foreground">{row.value}</p>}
      <p className="text-muted-foreground">{row.origin ? `Origem: ${row.origin}. ` : ""}Usado em: {row.documents.map((d) => `${DOC_LABEL[d.kind]}${d.occurrences > 1 ? ` (${d.occurrences} trechos)` : ""}`).join(", ")}.</p>
      {a && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{a.where}{/[.!?]$/.test(a.where) ? "" : "."}</span>
          {a.document && onOpenStage && <button type="button" className="font-medium underline" onClick={() => onOpenStage(STAGE[a.document!])}>Abrir {DOC_LABEL[a.document]}</button>}
          {a.kind === "corrigir_cadastro" && <a className="font-medium underline" href="/configuracoes">Abrir Configurações do órgão</a>}
          {a.kind === "conferir_fonte" && canKeep && <button type="button" disabled={keeping} className="font-medium underline disabled:text-muted-foreground" onClick={() => onKeep(row)}>Conferi: manter o valor</button>}
        </p>
      )}
    </li>
  );
}

export function ProcessReviewList({ data, onOpenStage, canKeep = false, keeping = false, onKeep = () => undefined }: {
  data: ProcessReviewData; onOpenStage?: (s: ReviewStage) => void; canKeep?: boolean; keeping?: boolean; onKeep?: (row: ReviewRowView) => void;
}) {
  const [doc, setDoc] = React.useState<DocKind | "">("");
  const [state, setState] = React.useState<ReviewRowView["state"] | "">("");
  const [limit, setLimit] = React.useState(PAGE);
  const [recoveredOpen, setRecoveredOpen] = React.useState(false);
  const inDoc = (r: ReviewRowView) => !doc || r.documents.some((d) => d.kind === doc);
  const open = data.rows.filter((r) => r.open && inDoc(r) && (!state || r.state === state));
  const recovered = data.rows.filter((r) => !r.open && inDoc(r));
  const row = (r: ReviewRowView) => <Row key={r.key} row={r} onOpenStage={onOpenStage} canKeep={canKeep} keeping={keeping} onKeep={onKeep} />;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-sm text-foreground" data-testid="process-review-summary">
        {data.summary.information === 0 ? "Nenhuma informação a resolver nas minutas." : `${plural(data.summary.information, "informação a resolver", "informações a resolver")}, que ${data.summary.information === 1 ? "aparece" : "aparecem"} em ${plural(data.summary.occurrences, "trecho", "trechos")} das minutas.`}
      </p>
      <p className="text-muted-foreground">{data.documents.map((d) => `${d.label}: ${STATUS_LABEL[d.status] ?? d.status}${d.occurrences ? `, ${plural(d.occurrences, "trecho", "trechos")}` : ""}`).join(" · ")}</p>
      {data.documents.filter((d) => d.reason).map((d) => <p key={d.kind} className="text-amber-700 dark:text-amber-300">{d.label}: {d.reason}</p>)}
      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-2">Documento
          <select className="rounded-md border border-input bg-background px-2 py-1.5" value={doc} onChange={(e) => { setDoc(e.target.value as DocKind | ""); setLimit(PAGE); }}>
            <option value="">Todos</option>{data.documents.filter((d) => d.occurrences > 0).map((d) => <option key={d.kind} value={d.kind}>{d.label}</option>)}
          </select></label>
        <label className="flex items-center gap-2">Situação
          <select className="rounded-md border border-input bg-background px-2 py-1.5" value={state} onChange={(e) => { setState(e.target.value as ReviewRowView["state"] | ""); setLimit(PAGE); }}>
            <option value="">Todas</option>{(Object.keys(STATE_LABEL) as ReviewRowView["state"][]).filter((s) => data.rows.some((r) => r.open && r.state === s)).map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
          </select></label>
      </div>
      <ul className="space-y-2">{open.slice(0, limit).map(row)}</ul>
      {open.length > limit && <button type="button" className="rounded-md border border-input px-3 py-1.5 font-medium" onClick={() => setLimit((n) => n + PAGE * 2)}>Mostrar mais ({open.length - limit})</button>}
      {recovered.length > 0 && (
        <Disclosure id="revisao-recuperados" open={recoveredOpen} onToggle={setRecoveredOpen} title={`Já preenchido por registros do órgão e do processo (${recovered.length})`}>
          <ul className="space-y-2">{recovered.map(row)}</ul>
        </Disclosure>
      )}
    </div>
  );
}

export default function ProcessReviewPanel({ processId, onOpenStage }: { processId: string; onOpenStage?: (s: ReviewStage) => void }) {
  const [open, setOpen] = React.useState(false);
  const utils = trpc.useUtils();
  const canKeep = useOrgRole().hasInstitutionalRole("manager");
  const query = trpc.procurementProcess.processReview.useQuery({ processId }, { enabled: open && !!processId, retry: false });
  const keep = trpc.institutionalTemplates.governed.keepAfterSourceChange.useMutation();
  const key = React.useRef<string | null>(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const data = query.data as ProcessReviewData | null | undefined;

  const doKeep = async (row: ReviewRowView) => {
    if (!data || !row.action?.catalogVersion) return;
    setNotice(null);
    try {
      await keep.mutateAsync({ processId, catalogVersion: row.action.catalogVersion, names: [row.key], confirm: true, expectedRevision: data.processRecordRevision, idempotencyKey: (key.current ??= crypto.randomUUID()) });
      key.current = null;
      setNotice({ kind: "ok", text: `${row.label}: valor mantido e conferência registrada.` });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) key.current = null;
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível registrar a conferência." });
    }
    await utils.procurementProcess.processReview.invalidate({ processId });
  };

  return (
    <div data-testid="process-review">
      <Disclosure id="revisao-do-processo" open={open} onToggle={setOpen} title="Revisão do processo"
        hint="Cada informação que falta ou precisa de conferência aparece uma vez, com os documentos em que é usada e onde resolver.">
        {query.isLoading && <p role="status" className="text-xs text-muted-foreground">Lendo as minutas do processo…</p>}
        {query.error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{plainMessage(query.error.message) ?? "Não foi possível ler a revisão do processo."}</p>}
        {data === null && <p className="text-xs text-muted-foreground">Os modelos institucionais não estão disponíveis neste ambiente.</p>}
        {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
        {data && <ProcessReviewList data={data} onOpenStage={onOpenStage} canKeep={canKeep} keeping={keep.isPending} onKeep={(r) => void doKeep(r)} />}
      </Disclosure>
    </div>
  );
}
