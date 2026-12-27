import { useState } from "react";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { judgmentApi, type BidderState, type CentralState } from "@/components/judgment/api";
import { CONDITION, DRAFT, messageParts, PENDING } from "@/components/judgment/view";
import type { DraftKind } from "../../../../server/domain/bidJudgment/types";
import { Choice, useAct, type Target } from "./shared";

const copy = async (text: string): Promise<void> => { try { await navigator.clipboard.writeText(text); toast.success("Mensagem copiada."); } catch { toast.error("O navegador não permitiu copiar. Selecione o texto e copie."); } };

/** Mensagem pronta para colar na plataforma: contador por parte e cópia travada quando passa do limite. */
export function MessageParts({ short, limit }: { short: string; limit: number | null }) {
  const parts = messageParts(short, limit);
  return <ol className="space-y-3">{parts.map((p, i) => <li key={i} className="rounded-md border border-border">
    <p className="whitespace-pre-wrap break-words p-3 text-sm">{p.text}</p>
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2"><span className={`text-xs tabular-nums ${p.exceeds ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{parts.length > 1 ? `Parte ${i + 1} de ${parts.length}, ` : ""}{p.length}{limit !== null ? ` de ${limit}` : ""} caracteres{p.exceeds ? `. Passa ${p.length - p.limit!} do limite` : ""}</span>
      <Button size="sm" className="ml-auto" disabled={p.exceeds} onClick={() => void copy(p.text)}><Copy className="h-3.5 w-3.5" />{p.exceeds ? "Reduza para copiar" : "Copiar mensagem"}</Button></div></li>)}</ol>;
}

function DraftEditor({ workspaceId, b, draft, limit, canWrite }: { workspaceId: string; b: BidderState; draft: BidderState["drafts"][number]; limit: number | null; canWrite: boolean }) {
  const [short, setShort] = useState(draft.value.short), [full, setFull] = useState(draft.value.full), [editing, setEditing] = useState(false), save = judgmentApi.saveDraft.useMutation(), out = judgmentApi.exportJudgment.useMutation(), { act, busy } = useAct();
  const changed = short !== draft.value.short || full !== draft.value.full;
  const download = (format: "docx" | "pdf") => act("exportar", () => out.mutateAsync({ workspaceId, bidderKey: b.bidderKey, what: draft.value.kind, format }), "Arquivo gerado.").then((r) => { if (r) window.location.assign(r.url); });
  return (
    <div className="space-y-4">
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

export function SessionPanel({ state, b, canWrite, onBidder, onOpen }: { state: CentralState; b: BidderState; canWrite: boolean; onBidder: (k: string) => void; onOpen: (t: Target) => void }) {
  const [kind, setKind] = useState<DraftKind>("diligencia"), [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set()), generate = judgmentApi.generateDraft.useMutation(), { act, busy } = useAct();
  const i = state.bidders.findIndex((x) => x.key === b.bidderKey), open = b.pendings.filter((p) => p.value.state !== "sanada"), chosen = open.filter((p) => !skipped.has(p.value.code)), draft = b.drafts.find((d) => d.value.kind === kind), limit = state.settings.value.messageLimit;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={i <= 0} onClick={() => onBidder(state.bidders[i - 1].key)} aria-label="Licitante anterior"><ChevronLeft className="h-4 w-4" /></Button>
        <p className="min-w-0 flex-1 truncate text-center text-sm"><strong>{b.bidder.name}</strong> <span className="text-muted-foreground">{i + 1} de {state.bidders.length}</span></p>
        <Button size="sm" variant="outline" disabled={i >= state.bidders.length - 1} onClick={() => onBidder(state.bidders[i + 1].key)} aria-label="Próximo licitante"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="grid gap-8 lg:grid-cols-2">
        <section><h3 className="mb-3 text-sm font-semibold">Pendências</h3>
          {!b.pendings.length && <p className="text-sm text-muted-foreground">Nenhuma pendência apontada. Isso não equivale a habilitação: confira os requisitos inconclusivos e não analisados.</p>}
          <ul className="divide-y divide-border rounded-md border border-border empty:hidden">{b.pendings.map(({ value: p }) => <li key={p.code} className="flex gap-3 p-3">
            {p.state !== "sanada" ? <Checkbox className="mt-0.5" aria-label={`Incluir ${p.code} na mensagem`} checked={!skipped.has(p.code)} onCheckedChange={(x) => setSkipped((s) => { const n = new Set(s); if (x) n.delete(p.code); else n.add(p.code); return n; })} /> : <span className="w-4" />}
            <div className="min-w-0 flex-1 space-y-1"><p className="flex flex-wrap items-center gap-2 text-sm font-medium">{p.code}. {p.requirementTitle}<StatusBadge label={PENDING[p.state].label} tone={PENDING[p.state].tone} /></p>
              <p className="text-sm text-muted-foreground">{p.problem}</p><p className="text-xs text-muted-foreground">{CONDITION[p.condition]}{p.conditionNote ? `. ${p.conditionNote}` : ""}{p.round > 1 ? ` Rodada ${p.round}.` : ""}</p>
              {p.evidences.slice(0, 3).map((e, k) => <button key={k} type="button" className="mr-3 text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen(e)}>{e.fileName}, página {e.page}</button>)}</div></li>)}</ul></section>
        <section className="space-y-4"><h3 className="text-sm font-semibold">Mensagem e minuta</h3>
          <div className="flex flex-wrap items-end gap-3"><div className="min-w-52 flex-1"><Choice id="kind" label="Tipo de texto" value={kind} onChange={setKind} options={(Object.keys(DRAFT) as DraftKind[]).map((k) => [k, DRAFT[k]] as const)} /></div>
            {canWrite && <Button variant={draft ? "outline" : "default"} disabled={!!busy || ((kind === "diligencia" || kind === "esclarecimento") && !chosen.length)} onClick={() => { if (draft?.value.editedByPerson && !window.confirm("Você editou esta minuta. Gerar de novo substitui o seu texto (a versão anterior fica no histórico). Continuar?")) return; void act("gerar", () => generate.mutateAsync({ workspaceId: state.workspaceId, bidderKey: b.bidderKey, kind, codes: chosen.map((p) => p.value.code), expectedRevision: draft?.revision ?? 0, replaceEdited: !!draft?.value.editedByPerson }), "Texto montado."); }}>{draft ? "Montar de novo" : "Montar o texto"}</Button>}</div>
          {limit === null && <p className="text-xs text-muted-foreground">Nenhum limite de caracteres informado para a plataforma. Você pode informar em Preparação.</p>}
          {draft ? <DraftEditor key={`${b.bidderKey}:${kind}:${draft.revision}`} workspaceId={state.workspaceId} b={b} draft={draft} limit={limit} canWrite={canWrite} /> : <p className="text-sm text-muted-foreground">O texto sai das pendências marcadas ao lado, com requisito, cláusula e o que é pedido.</p>}
        </section>
      </div>
    </div>
  );
}
