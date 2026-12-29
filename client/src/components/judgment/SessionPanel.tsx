import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { judgmentApi, type BidderState, type CentralState } from "@/components/judgment/api";
import { CONDITION, DRAFT, isOpenPending, messageParts, PENDING, pickCodes } from "@/components/judgment/view";
import type { DraftKind } from "../../../../server/domain/bidJudgment/types";
import { FiscalLater } from "./SequenceNote";
import { Choice, useAct, type Target } from "./shared";

const copy = async (text: string): Promise<void> => { try { await navigator.clipboard.writeText(text); toast.success("Mensagem copiada."); } catch { toast.error("O navegador não permitiu copiar. Selecione o texto e copie."); } };

/** Mensagem pronta para colar na plataforma: contador por parte e cópia travada quando passa do limite. */
export function MessageParts({ short, limit }: { short: string; limit: number | null }) {
  const parts = messageParts(short, limit);
  return <ol className="space-y-3">{parts.map((p, i) => <li key={i} className="rounded-md border border-border">
    <p className="whitespace-pre-wrap break-words p-3 text-sm">{p.text}</p>
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2"><span className={`text-xs tabular-nums ${p.exceeds ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{parts.length > 1 ? `Parte ${i + 1} de ${parts.length}, ` : ""}{p.length}{limit !== null ? ` de ${limit}` : ""} caracteres{p.exceeds ? `. Passa ${p.length - p.limit!} do limite` : ""}</span>
      {p.text.includes("[REVISAR]") && <span className="text-xs font-medium text-amber-800 dark:text-amber-200">Falta completar o que está marcado como [REVISAR]</span>}
      <Button size="sm" className="ml-auto" disabled={p.exceeds} onClick={() => void copy(p.text)}><Copy className="h-3.5 w-3.5" />{p.exceeds ? "Reduza para copiar" : "Copiar mensagem"}</Button></div></li>)}</ol>;
}

function DraftEditor({ workspaceId, b, draft, limit, canWrite, onDirty }: { onDirty: (d: boolean) => void; workspaceId: string; b: BidderState; draft: BidderState["drafts"][number]; limit: number | null; canWrite: boolean }) {
  const [short, setShort] = useState(draft.value.short), [full, setFull] = useState(draft.value.full), [editing, setEditing] = useState(false), save = judgmentApi.saveDraft.useMutation(), out = judgmentApi.exportJudgment.useMutation(), { act, busy } = useAct();
  const changed = short !== draft.value.short || full !== draft.value.full;
  // Texto digitado e não gravado: avisa antes de fechar ou recarregar a página.
  useEffect(() => { if (!changed) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener("beforeunload", warn); onDirty(true); return () => { window.removeEventListener("beforeunload", warn); onDirty(false); }; }, [changed, onDirty]);
  const download = (format: "docx" | "pdf") => act("exportar", () => out.mutateAsync({ workspaceId, bidderKey: b.bidderKey, what: draft.value.kind, format }), "Arquivo gerado.").then((r) => { if (r) window.location.assign(r.url); });
  return (
    <div className="space-y-4">
      {draft.value.omitted.length > 0 && <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">A mensagem curta não trouxe tudo. Ficou só na minuta completa: {draft.value.omitted.join(", ")}.</p>}
      <MessageParts short={short} limit={limit} />
      {editing && <><div className="space-y-1"><label htmlFor="short" className="text-xs text-muted-foreground">Mensagem para a plataforma (as partes são separadas por uma linha com três traços)</label><Textarea id="short" rows={6} value={short} onChange={(e) => setShort(e.target.value)} /></div>
        <div className="space-y-1"><label htmlFor="full" className="text-xs text-muted-foreground">Minuta completa</label><Textarea id="full" rows={14} value={full} onChange={(e) => setFull(e.target.value)} /></div></>}
      <div className="flex flex-wrap gap-2">
        {canWrite && <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>{editing ? "Fechar edição" : "Ver e editar a minuta completa"}</Button>}
        {canWrite && changed && <Button size="sm" disabled={!!busy} onClick={() => void act("salvar", () => save.mutateAsync({ workspaceId, bidderKey: b.bidderKey, kind: draft.value.kind, short, full, expectedRevision: draft.revision }), "Minuta gravada.")}>Salvar minuta</Button>}
        {canWrite && !changed && (["docx", "pdf"] as const).map((f) => <Button key={f} size="sm" variant="ghost" disabled={!!busy} onClick={() => void download(f)}>Baixar em {f === "docx" ? "Word" : "PDF"}</Button>)}
      </div>
      <p className="text-xs text-muted-foreground">Minuta de apoio, sem valor de decisão. Depende da sua revisão e do ato da autoridade competente.</p>
    </div>
  );
}

export function SessionPanel({ fiscal, fiscalNote, state, b, canWrite, onBidder, onOpen }: { fiscal: readonly string[]; fiscalNote: string | undefined; state: CentralState; b: BidderState; canWrite: boolean; onBidder: (k: string) => void; onOpen: (t: Target) => void }) {
  const [kind, setKind] = useState<DraftKind>("diligencia"), [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set()), [dirty, setDirty] = useState(false), [added, setAdded] = useState<ReadonlySet<string>>(new Set()), generate = judgmentApi.generateDraft.useMutation(), { act, busy } = useAct();
  const i = state.bidders.findIndex((x) => x.key === b.bidderKey), [showClosed, setShowClosed] = useState(false), onOffer = kind === "aceitacao" || kind === "desclassificacao";
  const open = b.pendings.filter((p) => isOpenPending(p.value.state)), offer = [...(b.comparison?.points ?? []).map((p) => ({ code: p.code, title: `${p.item}, ${p.field.toLowerCase()}`, message: p.message, severity: p.severity })), ...(b.engineering?.points ?? []).map((p) => ({ code: p.code, title: p.area, message: p.message, severity: p.severity }))].filter((p) => p.severity !== "informacao");
  // Regularidade fiscal: aparece sempre, mas só entra no texto se a pessoa marcar.
  const early = new Set(open.filter((p) => fiscal.includes(p.value.requirementKey)).map((p) => p.value.code));
  const request = kind === "diligencia" || kind === "esclarecimento", codes = [...(onOffer ? [] : pickCodes(open.map((p) => p.value.code), early, skipped, added)), ...(onOffer ? offer.map((p) => p.code).filter((c) => !skipped.has(c)) : request ? offer.map((p) => p.code).filter((c) => added.has(c)) : [])];
  const leave = () => !dirty || window.confirm("Há texto digitado que ainda não foi salvo. Sair mesmo assim?");
  const mark = (code: string, on: boolean) => (onOffer || (code.startsWith("P-") && !early.has(code)) ? setSkipped((s) => { const n = new Set(s); if (on) n.delete(code); else n.add(code); return n; }) : setAdded((s) => { const n = new Set(s); if (on) n.add(code); else n.delete(code); return n; }));
  const rows = b.pendings.filter((p) => showClosed || isOpenPending(p.value.state)), closed = b.pendings.length - open.length;
  const draft = b.drafts.find((d) => d.value.kind === kind), limit = state.settings.value.messageLimit;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={i <= 0} onClick={() => { if (leave()) onBidder(state.bidders[i - 1].key); }} aria-label="Licitante anterior"><ChevronLeft className="h-4 w-4" /></Button>
        <p className="min-w-0 flex-1 truncate text-center text-sm"><strong>{b.bidder.name}</strong> <span className="text-muted-foreground">{i + 1} de {state.bidders.length}</span></p>
        <Button size="sm" variant="outline" disabled={i >= state.bidders.length - 1} onClick={() => { if (leave()) onBidder(state.bidders[i + 1].key); }} aria-label="Próximo licitante"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="grid gap-8 lg:grid-cols-2">
        <section><h3 className="mb-3 text-sm font-semibold">Pendências</h3>{early.size > 0 && <FiscalLater note={fiscalNote} />}
          {!b.pendings.length && <p className="text-sm text-muted-foreground">Nenhuma pendência apontada. Isso não equivale a habilitação: confira os requisitos inconclusivos e não analisados.</p>}
          <ul className="divide-y divide-border rounded-md border border-border empty:hidden">{rows.map(({ value: p }) => <li key={p.code} className="flex gap-3 p-3">
            {isOpenPending(p.state) && !onOffer ? <Checkbox className="mt-0.5" aria-label={`Incluir ${p.code} na mensagem`} checked={early.has(p.code) ? added.has(p.code) : !skipped.has(p.code)} onCheckedChange={(x) => mark(p.code, x === true)} /> : <span className="w-4" />}
            <div className="min-w-0 flex-1 space-y-1"><p className="flex flex-wrap items-center gap-2 text-sm font-medium">{p.code}. {p.requirementTitle}<StatusBadge label={PENDING[p.state].label} tone={PENDING[p.state].tone} /></p>
              <p className="text-sm text-muted-foreground">{p.problem}</p><p className="text-xs text-muted-foreground">{CONDITION[p.condition]}{p.conditionNote ? `. ${p.conditionNote}` : ""}{p.round > 1 ? ` Rodada ${p.round}.` : ""}</p>
              {p.evidences.slice(0, 3).map((e, k) => <button key={k} type="button" className="mr-3 text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen(e)}>{e.fileName}, página {e.page}</button>)}</div></li>)}</ul>
          {closed > 0 && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShowClosed((x) => !x)}>{showClosed ? "Ocultar as resolvidas" : `Mostrar ${closed} sanada(s) ou encerrada(s)`}</Button>}
          {offer.length > 0 && <div className="mt-6"><h3 className="mb-3 text-sm font-semibold">Pontos da proposta e da planilha</h3><ul className="divide-y divide-border rounded-md border border-border">{offer.map((p) => <li key={p.code} className="flex gap-3 p-3">{onOffer || request ? <Checkbox className="mt-0.5" aria-label={`Incluir ${p.code} no texto`} checked={onOffer ? !skipped.has(p.code) : added.has(p.code)} onCheckedChange={(x) => mark(p.code, x === true)} /> : <span className="w-4" />}<div className="min-w-0 flex-1"><p className="text-sm font-medium">{p.code}. {p.title}</p><p className="text-sm text-muted-foreground">{p.message}</p></div></li>)}</ul></div>}</section>
        <section className="space-y-4"><h3 className="text-sm font-semibold">Mensagem e minuta</h3>
          <div className="flex flex-wrap items-end gap-3"><div className="min-w-52 flex-1"><Choice id="kind" label="Tipo de texto" value={kind} onChange={(k) => { if (leave()) setKind(k); }} options={(Object.keys(DRAFT) as DraftKind[]).map((k) => [k, DRAFT[k]] as const)} /></div>
            {canWrite && <Button variant={draft ? "outline" : "default"} disabled={!!busy || (request && !codes.length)} onClick={() => { if (!leave()) return; if (draft?.value.editedByPerson && !window.confirm("Você editou esta minuta. Gerar de novo substitui o seu texto (a versão anterior fica no histórico). Continuar?")) return; void act("gerar", () => generate.mutateAsync({ workspaceId: state.workspaceId, bidderKey: b.bidderKey, kind, codes, expectedRevision: draft?.revision ?? 0, replaceEdited: !!draft?.value.editedByPerson }), "Texto montado."); }}>{draft ? "Montar de novo" : "Montar o texto"}</Button>}</div>
          {limit === null && <p className="text-xs text-muted-foreground">Nenhum limite de caracteres informado para a plataforma. Você pode informar em Preparação.</p>}
          {draft ? <DraftEditor key={`${b.bidderKey}:${kind}:${draft.revision}`} workspaceId={state.workspaceId} b={b} draft={draft} limit={limit} canWrite={canWrite} onDirty={setDirty} /> : <p className="text-sm text-muted-foreground">O texto sai dos pontos marcados ao lado, com requisito, cláusula e o que é pedido.</p>}
        </section>
      </div>
    </div>
  );
}
