import React from "react";
import { trpc } from "../../lib/trpc";

export type ExternalLegalTarget =
  | { kind: "direct"; workspaceId: string }
  | { kind: "addendum"; contractId: string; addendumId: string };

/**
 * PROMPT 16 / LICIGOV-MODULAR — parecer jurídico produzido FORA do LiciGov Pro (ou dispensa fundamentada da análise), registrado
 * no próprio processo consumidor (Contratação Direta ou Aditivo contratual). A Procuradoria não precisa usar a plataforma: o servidor anexa o parecer existente ou
 * informa a referência do ato. O registro não é parecer do sistema e nunca é apresentado como assinado ou conferido pelo sistema.
 */

type Outcome = "parecer_externo_anexado" | "parecer_externo_referenciado" | "analise_dispensada";
type Conclusion = "favoravel" | "com_ressalvas" | "desfavoravel" | "nao_informada";

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ext-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const CORRESPONDENCE: Record<string, { label: string; cls: string }> = {
  corresponde: { label: "Corresponde à instrução atual (declarado por quem registrou)", cls: "text-green-700 dark:text-green-300" },
  divergente: { label: "A contratação mudou depois do registro — reavaliação jurídica necessária", cls: "text-amber-700 dark:text-amber-300" },
  nao_verificavel: { label: "Estado da contratação no registro não verificável", cls: "text-amber-700 dark:text-amber-300" },
};

const CONCLUSION_LABELS: Record<Conclusion, string> = {
  favoravel: "Favorável", com_ressalvas: "Favorável com ressalvas", desfavoravel: "Desfavorável", nao_informada: "Não informar",
};

export default function ExternalLegalOpinionCard({ target, readOnly = false }: { target: ExternalLegalTarget; readOnly?: boolean }) {
  const utils = trpc.useUtils();
  const isDirect = target.kind === "direct";
  const directId = target.kind === "direct" ? target.workspaceId : "";
  const addendumIds = target.kind === "addendum" ? { contractId: target.contractId, addendumId: target.addendumId } : { contractId: "", addendumId: "" };
  const direct = trpc.directProcurement.getLegalOpinionCompliance.useQuery({ workspaceId: directId }, { enabled: isDirect });
  const addendum = trpc.contractWorkspace.getAddendumExternalLegalOpinion.useQuery(addendumIds, { enabled: !isDirect });
  const [open, setOpen] = React.useState(false);
  const [outcome, setOutcome] = React.useState<Outcome>("parecer_externo_anexado");
  const [reference, setReference] = React.useState("");
  const [authorName, setAuthorName] = React.useState("");
  const [authorRole, setAuthorRole] = React.useState("");
  const [actDate, setActDate] = React.useState("");
  const [conclusion, setConclusion] = React.useState<Conclusion>("nao_informada");
  const [notes, setNotes] = React.useState("");
  const [file, setFile] = React.useState<{ fileName: string; fileBase64: string; mimeType: string } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = React.useState(newKey);
  const [downloadId, setDownloadId] = React.useState<string | null>(null);

  const onSuccess = () => {
    setOpen(false); setReference(""); setAuthorName(""); setAuthorRole(""); setActDate(""); setNotes(""); setFile(null);
    setConclusion("nao_informada"); setIdempotencyKey(newKey());
    if (isDirect) void utils.directProcurement.getLegalOpinionCompliance.invalidate({ workspaceId: directId });
    else void utils.contractWorkspace.getAddendumExternalLegalOpinion.invalidate(addendumIds);
  };
  const recordDirect = trpc.directProcurement.recordExternalLegalOpinion.useMutation({ onSuccess });
  const recordAddendum = trpc.contractWorkspace.recordAddendumExternalLegalOpinion.useMutation({ onSuccess });
  const record = isDirect ? recordDirect : recordAddendum;
  const dlDirect = trpc.directProcurement.getExternalLegalOpinionDownload.useQuery(
    { workspaceId: directId, decisionId: downloadId ?? "" }, { enabled: isDirect && !!downloadId },
  );
  const dlAddendum = trpc.contractWorkspace.getAddendumExternalLegalOpinionDownload.useQuery(
    { ...addendumIds, decisionId: downloadId ?? "" }, { enabled: !isDirect && !!downloadId },
  );
  const downloadUrl = isDirect ? dlDirect.data?.url : dlAddendum.data?.url;
  React.useEffect(() => {
    if (downloadUrl) { window.open(downloadUrl, "_blank", "noopener"); setDownloadId(null); }
  }, [downloadUrl]);

  const onFile = (f: File | undefined) => {
    if (!f) { setFile(null); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      setFile({ fileName: f.name, fileBase64: result.includes(",") ? result.slice(result.indexOf(",") + 1) : result, mimeType: f.type || "application/octet-stream" });
    };
    reader.readAsDataURL(f);
  };

  const ext = isDirect ? direct.data?.external ?? null : addendum.data?.current ?? null;
  const currentRevision = (isDirect ? direct.data?.currentRevision : addendum.data?.currentRevision) ?? 0;
  const status: { text: string; ok: boolean } | null = isDirect
    ? (direct.data ? { text: direct.data.compliance.message, ok: direct.data.compliance.satisfied } : null)
    : (addendum.data ? (ext
      ? { text: ext.correspondence === "corresponde" ? `Registrado sobre a versão vigente do termo (v${addendum.data.termVersion ?? "?"}).` : "O termo mudou depois do registro — registre o parecer sobre a versão vigente.", ok: ext.correspondence === "corresponde" }
      : { text: "Nenhum parecer externo registrado para este aditivo.", ok: false }) : null);
  const subject = isDirect ? "esta contratação na situação atual" : "a versão vigente do termo deste aditivo";
  const dispensa = outcome === "analise_dispensada";
  const input = "w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

  return (
    <div className="space-y-2 border-t border-border pt-3" data-testid="external-legal-opinion">
      {status && (
        <p className={`text-xs font-medium ${status.ok ? "text-green-700 dark:text-green-300" : "text-amber-700 dark:text-amber-300"}`} data-testid="legal-compliance">
          {status.text}
        </p>
      )}
      {ext && (
        <div className="space-y-0.5 rounded-md bg-muted px-3 py-2 text-xs">
          <p className="font-medium text-foreground">{ext.view.outcomeLabel}</p>
          <p className="text-muted-foreground">
            {ext.basisReference} · {ext.decidedAt} · {ext.outcome === "analise_dispensada" ? "autoridade" : "autor"}: {ext.decidedByName} ({ext.decidedByRole})
            {ext.view.conclusion ? ` · conclusão informada: ${CONCLUSION_LABELS[ext.view.conclusion as Conclusion] ?? ext.view.conclusion}` : ""}
            {ext.revision > 1 ? ` · rev. ${ext.revision} (registros anteriores preservados)` : ""}
          </p>
          <p className={CORRESPONDENCE[ext.correspondence]?.cls}>{CORRESPONDENCE[ext.correspondence]?.label}</p>
          {ext.view.file && (
            <button type="button" className="text-primary underline" onClick={() => setDownloadId(ext.id)}>
              Baixar {ext.view.file.name} (sha256 {ext.view.file.sha256.slice(0, 12)}…)
            </button>
          )}
          <p className="text-muted-foreground">Registro de ato externo: assinatura e conteúdo não verificados pelo sistema.</p>
        </div>
      )}
      {!readOnly && !open && (
        <button type="button" onClick={() => setOpen(true)}
          className="w-full rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">
          {ext ? "Registrar novo parecer externo ou dispensa" : "Registrar parecer jurídico produzido externamente"}
        </button>
      )}
      {!readOnly && open && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <div className="flex flex-wrap gap-3 text-xs">
            {([
              ["parecer_externo_anexado", "Anexar o parecer"],
              ["parecer_externo_referenciado", "Informar só a referência"],
              ["analise_dispensada", "Análise jurídica dispensada"],
            ] as const).map(([v, l]) => (
              <label key={v} className="flex items-center gap-1">
                <input type="radio" name={`ext-outcome-${isDirect ? directId : addendumIds.addendumId}`} checked={outcome === v} onChange={() => setOutcome(v)} /> {l}
              </label>
            ))}
          </div>
          <input className={input} value={reference} onChange={(e) => setReference(e.target.value)}
            placeholder={dispensa ? "Referência do ato que fundamenta a dispensa (ex.: Decreto nº 12/2026, art. 3º)" : "Identificação do parecer (ex.: Parecer nº 45/2026 — Proc. 123/2026)"} />
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={input} value={authorName} onChange={(e) => setAuthorName(e.target.value)} placeholder={dispensa ? "Autoridade responsável" : "Autor (pessoa ou órgão)"} />
            <input className={input} value={authorRole} onChange={(e) => setAuthorRole(e.target.value)} placeholder={dispensa ? "Cargo" : "Cargo (se constar no documento)"} />
            <label className="text-xs text-muted-foreground">Data do {dispensa ? "ato" : "parecer"}
              <input type="date" className={input} value={actDate} onChange={(e) => setActDate(e.target.value)} />
            </label>
            {!dispensa && (
              <label className="text-xs text-muted-foreground">Conclusão
                <select className={input} value={conclusion} onChange={(e) => setConclusion(e.target.value as Conclusion)}>
                  {(Object.keys(CONCLUSION_LABELS) as Conclusion[]).map((c) => <option key={c} value={c}>{CONCLUSION_LABELS[c]}</option>)}
                </select>
              </label>
            )}
          </div>
          {outcome === "parecer_externo_anexado" && (
            <input type="file" className="text-xs" onChange={(e) => onFile(e.target.files?.[0])} />
          )}
          <textarea className={`${input} resize-y`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
            placeholder={dispensa ? "Fundamento da dispensa da análise jurídica (obrigatório)" : "Observações (opcional)"} />
          <p className="text-xs text-muted-foreground">
            Ao registrar, você declara que este {dispensa ? "ato" : "parecer"} se refere a {subject}. Se isso mudar depois, o sistema pedirá reavaliação.
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={record.isPending}
              onClick={() => {
                const fields = {
                  outcome, reference, authorName, authorRole: authorRole.trim() || undefined, actDate,
                  conclusion: dispensa ? undefined : conclusion, notes: notes.trim() || undefined,
                  file: outcome === "parecer_externo_anexado" && file ? file : undefined,
                  expectedRevision: currentRevision, idempotencyKey,
                };
                if (isDirect) recordDirect.mutate({ workspaceId: directId, ...fields });
                else recordAddendum.mutate({ ...addendumIds, ...fields });
              }}
              className="flex-1 rounded-md bg-yellow-500 px-4 py-2 text-sm font-medium text-white hover:bg-yellow-600 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
              {record.isPending ? "Registrando…" : dispensa ? "Registrar dispensa da análise" : "Registrar parecer externo"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-border px-3 py-2 text-sm">Cancelar</button>
          </div>
          {record.isError && <p className="text-xs text-red-600 dark:text-red-400">{record.error.message}</p>}
        </div>
      )}
    </div>
  );
}
