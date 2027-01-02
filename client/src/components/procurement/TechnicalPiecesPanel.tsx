import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { EMPTY_PIECE, PIECE_ACCEPT, PIECE_TYPES, fileSizeLabel, pieceDeclaration, pieceFormOf, pieceFormProblems, pieceMime, pieceTypeLabel, type PieceForm, type PieceType } from "@/lib/projetoBasicoView";

/**
 * PB-DOC-JOURNEY-01 — projeto e peças técnicas feitos FORA do sistema: o arquivo original é guardado como foi recebido, com versão, origem e responsável
 * DECLARADOS por quem registra. Registrar não é conferência técnica, e a tela diz isso. Papel, integridade, versão e acesso são do servidor.
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `peca-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const INPUT = "mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const LINK = "font-medium text-primary underline disabled:text-muted-foreground";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const dateBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

type Editing = { readonly pieceId: string | null; readonly expectedRevision: number };

export function usePieceDownload(processId: string) {
  const download = trpc.procurementProcess.technicalPieceDownload.useMutation();
  const [error, setError] = React.useState<string | null>(null);
  const run = async (pieceId: string, revision: number) => {
    setError(null);
    try {
      const r = await download.mutateAsync({ processId, pieceId, revision });
      // O servidor entrega os bytes que acabou de conferir com o SHA-256 registrado; aqui eles só viram arquivo.
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.contentBase64), (c) => c.charCodeAt(0))], { type: r.mimeType }));
      const a = document.createElement("a");
      a.href = url; a.download = r.fileName; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { setError(plainMessage((e as { message?: string }).message) ?? "Não foi possível baixar o arquivo."); }
  };
  return { run, busy: download.isPending, error };
}

export default function TechnicalPiecesPanel({ processId, onChanged }: { processId: string; onChanged?: () => void | Promise<unknown> }) {
  const utils = trpc.useUtils();
  const { hasRole, hasInstitutionalRole } = useOrgRole();
  const canAuthor = hasRole("operator");
  const isManager = hasInstitutionalRole("manager");
  const list = trpc.procurementProcess.technicalPieces.useQuery({ processId }, { enabled: !!processId, retry: false });
  const definition = trpc.procurementProcess.definitionDocument.useQuery({ processId }, { enabled: !!processId, retry: false });
  const register = trpc.procurementProcess.registerTechnicalPiece.useMutation();
  const withdraw = trpc.procurementProcess.withdrawTechnicalPiece.useMutation();
  const download = usePieceDownload(processId);
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [form, setForm] = React.useState<PieceForm>(EMPTY_PIECE);
  const [file, setFile] = React.useState<File | null>(null);
  const [reading, setReading] = React.useState(false);
  const [withdrawing, setWithdrawing] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [tried, setTried] = React.useState(false);
  const key = React.useRef<string | null>(null);
  const withdrawKey = React.useRef<string | null>(null);

  const pieces = list.data?.pieces ?? [];
  const active = pieces.filter((p) => p.current.outcome === "registrada");
  const withdrawn = pieces.filter((p) => p.current.outcome === "retirada");
  const busy = register.isPending || withdraw.isPending || reading;
  const problems = pieceFormProblems(form, file, today());
  const set = (patch: Partial<PieceForm>) => { key.current = null; setForm((f) => ({ ...f, ...patch })); };
  const close = () => { setEditing(null); setForm(EMPTY_PIECE); setFile(null); setTried(false); key.current = null; };
  const start = (e: Editing, f: PieceForm) => { setNotice(null); setWithdrawing(null); setTried(false); setFile(null); key.current = null; setForm(f); setEditing(e); };
  const reload = async () => {
    await utils.procurementProcess.technicalPieces.invalidate({ processId });
    void utils.procurementProcess.boundTemplateComposition.invalidate();
    void utils.procurementProcess.officialSummary.invalidate({ processId, kind: "projeto_basico" });
    void utils.procurementProcess.officialSummary.invalidate({ processId, kind: "edital" });
    void utils.procurementProcess.processReview.invalidate({ processId });
    await onChanged?.();
  };

  const submit = async () => {
    setTried(true);
    if (!editing || !file || problems.length > 0) return;
    setNotice(null);
    setReading(true);
    try {
      const url = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result ?? "")); r.onerror = () => fail(new Error("Não foi possível ler o arquivo escolhido.")); r.readAsDataURL(file); });
      await register.mutateAsync({
        processId, ...(editing.pieceId ? { pieceId: editing.pieceId } : {}), expectedRevision: editing.expectedRevision, idempotencyKey: (key.current ??= newKey()), declaration: pieceDeclaration(form),
        file: { fileName: file.name, fileBase64: url.slice(url.indexOf(",") + 1), mimeType: pieceMime(file.name, file.type) },
      });
      const again = !!editing.pieceId;
      close();
      await reload();
      setNotice({ kind: "ok", text: again ? "Nova versão registrada. A anterior continua no histórico." : "Peça registrada no processo." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      // Resposta do servidor encerra a tentativa; sem resposta, o reenvio usa a mesma chave e não duplica a peça.
      if (err.data?.code) key.current = null;
      if (err.data?.code === "CONFLICT") await reload();
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível registrar a peça." });
    } finally { setReading(false); }
  };

  const doWithdraw = async (pieceId: string, expectedRevision: number) => {
    setNotice(null);
    try {
      await withdraw.mutateAsync({ processId, pieceId, expectedRevision, idempotencyKey: (withdrawKey.current ??= newKey()), reason: reason.trim() });
      withdrawKey.current = null; setWithdrawing(null); setReason("");
      await reload();
      setNotice({ kind: "ok", text: "Peça retirada. O arquivo e as versões continuam no histórico." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) withdrawKey.current = null;
      if (err.data?.code === "CONFLICT") await reload();
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível retirar a peça." });
    }
  };

  const text = (label: string, k: keyof PieceForm, required = false, hint?: string) => (
    <label className="block text-xs text-foreground"><span className="font-medium">{label}{required ? " *" : ""}</span>
      <input type={k === "documentDate" ? "date" : "text"} value={form[k]} max={k === "documentDate" ? today() : undefined} disabled={busy} data-field={`piece-${k}`} onChange={(e) => set({ [k]: e.target.value } as Partial<PieceForm>)} className={INPUT} />
      {hint && <span className="text-2xs text-muted-foreground">{hint}</span>}
    </label>
  );

  const formEl = editing && (
    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3" data-testid="piece-form">
      <p className="text-sm font-semibold text-foreground">{editing.pieceId ? "Nova versão da peça" : "Registrar arquivo feito fora do sistema"}</p>
      <label className="block text-xs text-foreground"><span className="font-medium">Arquivo *</span>
        <input type="file" accept={PIECE_ACCEPT} disabled={busy} onChange={(e) => { key.current = null; setFile(e.target.files?.[0] ?? null); }} className="mt-1 block w-full text-sm" />
        <span className="text-2xs text-muted-foreground">PDF, Word, Excel, imagem ou texto, até 7 MB. Desenhos em PDF.</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-foreground"><span className="font-medium">Tipo *</span>
          <select value={form.type} disabled={busy} data-field="piece-type" onChange={(e) => set({ type: e.target.value as PieceType | "" })} className={INPUT}>
            <option value="">Selecione</option>{PIECE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {text("Título", "title", true)}
        {text("Versão que consta no documento", "externalVersion", true, "Por exemplo, R02.")}
        {text("Quem elaborou", "origin", true, "Setor, empresa ou profissional.")}
      </div>
      <fieldset className="text-xs"><legend className="font-medium text-foreground">Situação *</legend>
        <div className="mt-1 flex flex-col gap-1">
          <label className="flex items-start gap-2"><input type="radio" name={`piece-situation-${processId}`} checked={form.situation === "PRELIMINAR"} disabled={busy} onChange={() => set({ situation: "PRELIMINAR" })} /> Preliminar: ainda pode mudar</label>
          <label className="flex items-start gap-2"><input type="radio" name={`piece-situation-${processId}`} checked={form.situation === "OFICIAL"} disabled={busy || !isManager} onChange={() => set({ situation: "OFICIAL" })} /> Versão final do órgão{isManager ? "" : " (só gestor ou gestora registra)"}</label>
        </div>
      </fieldset>
      <details className="text-xs"><summary className="cursor-pointer font-medium text-foreground">Data, responsável técnico e ART ou RRT, se constarem no documento</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">{text("Data do documento", "documentDate")}{text("Responsável técnico", "technicalResponsible")}{text("Registro profissional", "technicalRegistry")}{text("ART ou RRT", "artRrt")}</div>
      </details>
      {tried && problems.length > 0 && <ul role="alert" className="list-disc pl-4 text-xs text-destructive">{problems.map((m) => <li key={m}>{m}</li>)}</ul>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void submit()} className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">{busy ? "Registrando…" : editing.pieceId ? "Registrar nova versão" : "Registrar peça"}</button>
        <button type="button" disabled={busy} onClick={close} className="rounded-md border border-input px-3 py-1.5 text-sm font-medium hover:bg-accent">Cancelar</button>
      </div>
    </div>
  );

  return (
    <section aria-label="Projeto e peças técnicas feitos fora do sistema" data-testid="technical-pieces" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 max-w-3xl">
          <h2 className="font-semibold text-foreground">Projeto e peças técnicas feitos fora do sistema{active.length ? ` (${active.length})` : ""}</h2>
          <p className="text-xs text-muted-foreground">Guarde aqui o projeto, os memoriais, as planilhas, o cronograma e os desenhos como foram recebidos. Os dados são os declarados por quem registra: o sistema não confere cálculo, autoria, ART ou RRT.</p>
        </div>
        {canAuthor && !editing && <button type="button" onClick={() => start({ pieceId: null, expectedRevision: 0 }, EMPTY_PIECE)} className="rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent">Registrar arquivo</button>}
      </div>
      {definition.data?.projetoBasico.official && <p role="note" className="text-xs text-amber-800 dark:text-amber-200">O Projeto Básico já foi emitido com a relação de peças daquele momento. Trocar, corrigir ou retirar uma peça agora fica registrado, mas não muda o que foi emitido. Enquanto as peças registradas forem diferentes da relação emitida, uma nova versão do Projeto Básico e um novo Edital com ele ficam impedidos; para liberar, registre de novo os dados emitidos ou peça ao gestor ou à gestora que retire a peça acrescentada depois.</p>}
      {editing && !editing.pieceId && formEl}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-destructive" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
      {download.error && <p role="alert" className="text-xs text-destructive">{download.error}</p>}
      {list.isLoading && <p role="status" className="text-xs text-muted-foreground">Lendo as peças…</p>}
      {list.error && <p role="alert" className="text-xs text-destructive">{plainMessage(list.error.message) ?? "Não foi possível ler as peças técnicas."}</p>}
      {list.data && active.length === 0 && !editing && <p className="text-sm text-muted-foreground">Nenhum arquivo registrado.</p>}
      <ul className="divide-y divide-border">
        {[...active, ...withdrawn].map((p) => {
          const { current } = p; const d = current.declaration; const gone = current.outcome === "retirada";
          return (
            <li key={p.pieceId} data-piece={p.pieceId} data-situation={gone ? "RETIRADA" : d.situation} className="space-y-1 py-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className={`min-w-0 break-words font-medium ${gone ? "text-muted-foreground line-through" : "text-foreground"}`}>{d.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${gone ? "bg-muted text-muted-foreground" : d.situation === "OFICIAL" ? "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300" : "bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}>{gone ? "Retirada" : d.situation === "OFICIAL" ? "Versão final, declarada pelo órgão" : "Preliminar"}</span>
              </div>
              <p className="break-words text-xs text-muted-foreground">
                {pieceTypeLabel(d.type)}, versão {d.externalVersion}. Elaborado por {d.origin}{d.documentDate ? `, em ${dateBr(d.documentDate)}` : ""}.
                {d.technicalResponsible ? ` Responsável técnico declarado: ${d.technicalResponsible}${d.technicalRegistry ? `, ${d.technicalRegistry}` : ""}.` : " Responsável técnico não informado."}
                {d.artRrt ? ` ART ou RRT declarada: ${d.artRrt}.` : " ART ou RRT não informada."}
              </p>
              <p className="break-all text-xs text-muted-foreground">{current.file.name} ({fileSizeLabel(current.file.sizeBytes)}), registrado por {current.recordedBy} em {dateBr(current.recordedAt)}.{gone ? ` Motivo da retirada: ${current.reason}` : ""}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {(!gone || isManager) && <button type="button" disabled={download.busy} className={LINK} onClick={() => void download.run(p.pieceId, current.revision)}>Baixar</button>}
                {canAuthor && !gone && (d.situation !== "OFICIAL" || isManager) && <button type="button" disabled={busy} className={LINK} onClick={() => start({ pieceId: p.pieceId, expectedRevision: current.revision }, pieceFormOf(d))}>Registrar nova versão</button>}
                {isManager && !gone && <button type="button" disabled={busy} className={LINK} onClick={() => { close(); setNotice(null); setReason(""); withdrawKey.current = null; setWithdrawing(p.pieceId); }}>Retirar</button>}
              </div>
              {editing?.pieceId === p.pieceId && formEl}
              {withdrawing === p.pieceId && (
                <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                  <label className="block"><span className="font-medium text-foreground">Motivo da retirada *</span>
                    <textarea rows={2} value={reason} disabled={busy} onChange={(e) => { withdrawKey.current = null; setReason(e.target.value); }} className={INPUT} /></label>
                  <p className="text-muted-foreground">Uma minuta que cita este arquivo precisa ser atualizada antes da emissão. O que já foi emitido não muda.</p>
                  <div className="flex gap-2">
                    <button type="button" disabled={busy || reason.trim().length < 10} onClick={() => void doWithdraw(p.pieceId, current.revision)} className="rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-white disabled:bg-muted disabled:text-muted-foreground">Retirar peça</button>
                    <button type="button" disabled={busy} onClick={() => setWithdrawing(null)} className="rounded-md border border-input px-3 py-1.5 text-sm font-medium hover:bg-accent">Cancelar</button>
                  </div>
                </div>
              )}
              <details className="text-2xs text-muted-foreground"><summary className="cursor-pointer">{p.history.length ? `Versões anteriores (${p.history.length}) e controle do arquivo` : "Controle do arquivo"}</summary>
                <p className="mt-1 break-all">SHA-256 {current.file.sha256}</p>
                {p.history.length > 0 && <ul className="mt-1 space-y-1">{p.history.map((h) => (
                  <li key={h.revision} className="break-words">Versão {h.declaration.externalVersion}, {h.file.name}, registrada por {h.recordedBy} em {dateBr(h.recordedAt)}. {(!gone || isManager) && <button type="button" disabled={download.busy} className={LINK} onClick={() => void download.run(p.pieceId, h.revision)}>Baixar</button>}</li>
                ))}</ul>}
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
