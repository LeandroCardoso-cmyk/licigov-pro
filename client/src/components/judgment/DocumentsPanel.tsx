import { useEffect, useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { trpc } from "@/lib/trpc";
import { judgmentApi, uploadJudgmentFile, useJudgmentUtils, type DocumentView } from "@/components/judgment/api";
import { FAILURE, PAGE_STATE, ROLE } from "@/components/judgment/view";
import type { DocumentRole } from "../../../../server/domain/bidJudgment/types";
import { Choice, reasonOf, useAct, type Target } from "./shared";

/** Uma leitura por vez nesta tela: cada chamada lê um lote e grava o que leu; sair da página só pausa. */
function useReader(workspaceId: string) {
  const read = judgmentApi.readDocument.useMutation(), utils = useJudgmentUtils(), alive = useRef(true), [reading, setReading] = useState<{ id: string; pagesRead: number; pagesTotal: number | null } | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const start = async (id: string): Promise<void> => {
    setReading({ id, pagesRead: 0, pagesTotal: null });
    try {
      for (;;) {
        const p = await read.mutateAsync({ workspaceId, documentId: id });
        if (!alive.current) return;
        setReading({ id, pagesRead: p.pagesRead, pagesTotal: p.pagesTotal });
        if (p.busy) { toast.info("Este documento já está sendo lido em outra janela. Atualize em instantes."); break; }
        if (p.done || p.status !== "pendente") break;
      }
    } catch (e) { toast.error(reasonOf(e, "A leitura parou. O que já foi lido está guardado; você pode continuar.")); }
    finally { if (alive.current) setReading(null); await Promise.all([utils.state.invalidate(), utils.bidder.invalidate()]); }
  };
  return { start, reading };
}

export function DocumentsPanel({ workspaceId, processId, bidderKey, documents, roles, canWrite, onOpen }: { workspaceId: string; processId: string; bidderKey: string; documents: readonly DocumentView[]; roles: readonly DocumentRole[]; canWrite: boolean; onOpen: (t: Target) => void }) {
  const mine = documents.filter((d) => d.bidderKey === bidderKey), current = mine.filter((d) => !d.superseded);
  const [role, setRole] = useState<DocumentRole>(roles[0]), [replaces, setReplaces] = useState(""), input = useRef<HTMLInputElement>(null);
  const { act, busy } = useAct(), { start, reading } = useReader(workspaceId);
  const createSession = trpc.ingestion.createSession.useMutation().mutateAsync, attach = judgmentApi.attachDocument.useMutation(), cancel = judgmentApi.cancelReading.useMutation(), retry = judgmentApi.retryPages.useMutation();
  const send = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      const r = await act("enviar", async () => attach.mutateAsync({ workspaceId, sessionId: await uploadJudgmentFile(file, processId, { createSession }), role, bidderKey, lot: "", supersedesId: replaces || null }), (x) => (x.created ? `${file.name} recebido. A leitura começou.` : `${file.name} já estava na Central.`));
      if (r) { setReplaces(""); await start(r.documentId); }
    }
    if (input.current) input.current.value = "";
  };
  return (
    <div className="space-y-4">
      {canWrite && <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <Choice label="O que é este arquivo" id={`role-${bidderKey || "certame"}`} value={role} onChange={setRole} options={roles.map((r) => [r, ROLE[r]] as const)} />
        <Choice label="Substitui um documento?" id={`replaces-${bidderKey || "certame"}`} value={replaces} onChange={setReplaces} options={[["", "Não, é um documento a mais"], ...current.map((d) => [d.id, `Substitui: ${d.fileName}`] as const)]} />
        <div><input ref={input} type="file" multiple={!replaces} className="sr-only" aria-label="Escolher arquivos" accept=".pdf,.docx,.xlsx,.csv,.txt" onChange={(e) => void send(e.target.files)} />
          <Button disabled={!!busy || !!reading} onClick={() => input.current?.click()}><Upload className="h-4 w-4" />{busy === "enviar" ? "Enviando…" : "Enviar arquivos"}</Button></div>
      </div>}
      {!mine.length && <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nenhum documento recebido ainda.</p>}
      <ul className="divide-y divide-border rounded-md border border-border empty:hidden">
        {mine.map((d) => {
          const live = reading?.id === d.id ? reading : null, total = live?.pagesTotal ?? d.pagesTotal, done = live?.pagesRead || d.pagesRead;
          return (
            <li key={d.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <button type="button" className="min-w-0 break-words text-left text-sm font-medium underline-offset-4 hover:underline" onClick={() => onOpen({ documentId: d.id, fileName: d.fileName, page: 1 })}>{d.fileName}</button>
                <span className="text-xs text-muted-foreground">{ROLE[d.role]}</span>
                {d.superseded ? <StatusBadge label="Versão anterior" tone="neutral" /> : live ? <StatusBadge label="Lendo" tone="info" /> : d.status === "lido" ? <StatusBadge label={d.unread.length ? `Lido, ${d.unread.length} página(s) sem leitura` : "Lido"} tone={d.unread.length ? "warning" : "success"} /> : d.status === "falhou" ? <StatusBadge label="Falhou" tone="danger" /> : <StatusBadge label={d.status === "cancelado" ? "Leitura cancelada" : "Leitura pendente"} tone="warning" />}
                {canWrite && !d.superseded && <span className="ml-auto flex gap-2">
                  {live ? <Button size="sm" variant="outline" onClick={() => void act("cancelar", () => cancel.mutateAsync({ workspaceId, documentId: d.id, cancel: true }))}>Cancelar leitura</Button>
                    : d.status !== "lido" && <Button size="sm" variant="outline" disabled={!!reading || !!busy} onClick={() => void (async () => { if (d.status === "cancelado") await act("retomar", () => cancel.mutateAsync({ workspaceId, documentId: d.id, cancel: false })); await start(d.id); })()}>{d.pagesRead ? "Continuar leitura" : "Ler documento"}</Button>}
                </span>}
              </div>
              {(live || (total && d.status !== "lido")) && total ? <div className="flex items-center gap-3"><Progress value={(done / total) * 100} className="h-1.5" /><span className="shrink-0 text-xs text-muted-foreground tabular-nums">{done} de {total} páginas</span></div> : null}
              <p className="text-xs text-muted-foreground">{d.status === "falhou" ? (FAILURE[d.failureCode ?? ""] ?? "Não foi possível abrir este arquivo. Envie outra cópia.") : `${d.pagesTotal ?? "?"} página(s), ${d.ocrPages} lida(s) da imagem. Identificação do arquivo: ${d.hash}`}</p>
              {d.unread.length > 0 && !d.superseded && <UnreadPages workspaceId={workspaceId} d={d} canWrite={canWrite} onOpen={onOpen} onRetry={() => void (async () => { await act("reler", () => retry.mutateAsync({ workspaceId, documentId: d.id })); await start(d.id); })()} disabled={!!reading || !!busy} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function UnreadPages({ workspaceId, d, canWrite, disabled, onOpen, onRetry }: { workspaceId: string; d: DocumentView; canWrite: boolean; disabled: boolean; onOpen: (t: Target) => void; onRetry: () => void }) {
  const [page, setPage] = useState<number | null>(null), [note, setNote] = useState(""), ack = judgmentApi.acknowledgePage.useMutation(), { act, busy } = useAct();
  return (
    <div className="rounded-md bg-muted/50 p-3 text-sm">
      <p>Estas páginas não foram lidas. Enquanto ninguém as conferir no original, o que faltar fica como inconclusivo, e não como ausente.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {d.unread.slice(0, 40).map((u) => <Button key={u.page} size="sm" variant={page === u.page ? "default" : "outline"} title={PAGE_STATE[u.state]} onClick={() => { setPage(u.page); onOpen({ documentId: d.id, fileName: d.fileName, page: u.page }); }}>Página {u.page}</Button>)}
        {d.unread.length > 40 && <span className="self-center text-xs text-muted-foreground">e mais {d.unread.length - 40}</span>}
        {canWrite && <Button size="sm" variant="ghost" disabled={disabled} onClick={onRetry}>Tentar ler de novo</Button>}
      </div>
      {canWrite && page !== null && <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input className="min-w-60 flex-1 bg-background" aria-label={`O que consta na página ${page}`} placeholder={`O que você viu na página ${page} do original`} value={note} onChange={(e) => setNote(e.target.value)} />
        <Button size="sm" disabled={note.trim().length < 3 || !!busy} onClick={() => void act("ack", () => ack.mutateAsync({ workspaceId, documentId: d.id, page, note }), `Página ${page} registrada.`).then((r) => { if (r !== undefined) { setPage(null); setNote(""); } })}>Registrar a página {page}</Button>
      </div>}
    </div>
  );
}
