import { useState } from "react";
import { SearchCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { judgmentApi, type BidderState, type FindingRow } from "@/components/judgment/api";
import { ADVICE, BLOCK, formatDate, RESULT, resultLabel } from "@/components/judgment/view";
import type { CheckResult } from "../../../../server/domain/bidJudgment/types";
import { FiscalLater } from "./SequenceNote";
import { Choice, reasonOf, TextField, useAct, type Target } from "./shared";

const MARK = { ok: "Atende", falha: "Não atende", duvida: "Em dúvida" } as const;

function History({ workspaceId, bidderKey, requirementKey }: { workspaceId: string; bidderKey: string; requirementKey: string }) {
  const q = judgmentApi.findingHistory.useQuery({ workspaceId, bidderKey, requirementKey });
  if (q.isError) return <p className="text-xs text-destructive">{reasonOf(q.error, "Não foi possível carregar o histórico.")}</p>;
  if (!q.data) return <p className="text-xs text-muted-foreground">Carregando o histórico…</p>;
  return <ol className="space-y-1 border-l border-border pl-3 text-xs text-muted-foreground">{q.data.findings.map((f) => <li key={f.revision}>Análise {f.revision}, {RESULT[f.value.result].label}{f.delta.length ? `. ${f.delta.join(" ")}` : ""}</li>)}{q.data.reviews.map((r) => <li key={`r${r.revision}`}>Conferência registrada sobre a análise {r.value.findingRevision}: {RESULT[r.value.result].label}{r.value.note ? `. ${r.value.note}` : ""}</li>)}</ol>;
}

function Finding({ workspaceId, bidderKey, row, canWrite, open, onToggle, onOpen }: { workspaceId: string; bidderKey: string; row: FindingRow; canWrite: boolean; open: boolean; onToggle: () => void; onOpen: (t: Target) => void }) {
  const f = row.finding, r = row.requirement, [result, setResult] = useState<CheckResult | "">(row.effective === "nao_analisado" ? "" : row.effective), [note, setNote] = useState(""), [history, setHistory] = useState(false);
  const review = judgmentApi.review.useMutation(), { act, busy } = useAct(), needsNote = result !== f.result || f.origin === "ia";
  return (
    <li id={`req-${r.key}`}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="min-w-0 flex-1 text-sm font-medium">{r.title}</span>
        {row.stale && <StatusBadge label="Desatualizada" tone="warning" />}
        {f.origin === "ia" && !row.reviewed && <StatusBadge label="Sugestão da IA, falta conferir" tone="cognitive" />}
        {row.reviewed && <StatusBadge label="Conferida" tone="neutral" />}
        <StatusBadge label={resultLabel(row.effective, !!row.reviewed)} tone={RESULT[row.effective].tone} />
      </button>
      {open && <div className="space-y-4 px-3 pb-4">
        <p className="text-sm">{f.rationale}</p>
        {f.recommendation !== "nenhuma" && <p className="text-sm font-medium">{ADVICE[f.recommendation]}</p>}
        {f.checks.length > 0 && <table className="w-full text-sm"><tbody className="divide-y divide-border">{f.checks.map((c, i) => <tr key={i}><td className="py-1.5 pr-3 align-top">{c.label}</td><td className="py-1.5 pr-3 align-top text-muted-foreground">{c.detail}</td><td className={`w-24 whitespace-nowrap py-1.5 text-right align-top text-xs font-medium ${c.outcome === "falha" ? "text-destructive" : c.outcome === "duvida" ? "text-amber-800 dark:text-amber-200" : "text-muted-foreground"}`}>{MARK[c.outcome]}</td></tr>)}</tbody></table>}
        {f.evidences.length > 0 ? <ul className="space-y-2">{f.evidences.map((e, i) => <li key={i} className="text-sm"><button type="button" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen(e)}>{e.fileName}, página {e.page}</button>{e.viaOcr && <span className="text-xs text-muted-foreground"> (texto lido da imagem)</span>}<p className="text-muted-foreground">“{e.excerpt}”</p></li>)}</ul> : <p className="text-sm text-muted-foreground">{f.coverageComplete ? "Nenhum trecho foi localizado nas páginas lidas." : "Ainda há páginas sem leitura; por isso não se conclui pela ausência."}</p>}
        <p className="text-xs text-muted-foreground">Exigência: “{r.excerpt.slice(0, 400)}”{r.clause ? ` (item ${r.clause}, página ${r.page})` : ""}</p>
        {canWrite && !row.stale && <form className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-[13rem_minmax(0,1fr)_auto] md:items-end" onSubmit={(e) => { e.preventDefault(); if (!result) return; void act("conferir", () => review.mutateAsync({ workspaceId, bidderKey, items: [{ requirementKey: r.key, findingRevision: row.findingRevision, result, note }] }), "Conferência registrada.").then((x) => { if (x !== undefined) setNote(""); }); }}>
          <Choice id={`rr-${r.key}`} label="O que você verificou" value={result} onChange={setResult} options={[...(result ? [] : [["", "Escolha"] as const]), ...(Object.keys(RESULT) as CheckResult[]).filter((k) => k !== "nao_analisado").map((k) => [k, RESULT[k].label] as const)]} />
          <div className="space-y-1"><label htmlFor={`rn-${r.key}`} className="text-xs text-muted-foreground">{needsNote ? "Por quê (obrigatório)" : "Observação"}</label><Textarea id={`rn-${r.key}`} rows={1} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <Button type="submit" variant="outline" disabled={!!busy || !result || (needsNote && note.trim().length < 5)}>Registrar conferência</Button>
        </form>}
        <Button size="sm" variant="ghost" onClick={() => setHistory((h) => !h)}>{history ? "Ocultar histórico" : "Ver histórico"}</Button>
        {history && <History workspaceId={workspaceId} bidderKey={bidderKey} requirementKey={r.key} />}
      </div>}
    </li>
  );
}

/** O servidor respondeu e recusou: tentar de novo é um pedido novo. Sem resposta (rede), a chave é a mesma e nada é pago duas vezes. */
const answered = (e: unknown): boolean => !!(e as { data?: { code?: string } } | null)?.data?.code;

export function FindingsPanel({ fiscal, fiscalNote, workspaceId, b, hasMatrix, canWrite, requirement, onRequirement, onOpen }: { fiscal: readonly string[]; fiscalNote: string | undefined; workspaceId: string; b: BidderState; hasMatrix: boolean; canWrite: boolean; requirement: string | null; onRequirement: (k: string | null) => void; onOpen: (t: Target) => void }) {
  const analyze = judgmentApi.analyze.useMutation(), assist = judgmentApi.assist.useMutation(), { act, busy } = useAct(), key = useIdempotencyKey(), [filter, setFilter] = useState<CheckResult | "todos">("todos");
  const run = () => act("analisar", () => analyze.mutateAsync({ workspaceId, bidderKey: b.bidderKey }), "Análise atualizada.");
  if (!hasMatrix) return <EmptyState icon={SearchCheck} title="Falta a lista de requisitos" description="Monte os requisitos do edital para comparar com os documentos deste licitante." />;
  if (!b.findings.length) return <EmptyState icon={SearchCheck} title="Documentos ainda não analisados" description="A análise compara cada requisito com os documentos lidos e mostra onde está cada evidência." action={canWrite ? { label: "Analisar documentos", onClick: () => void run() } : undefined} />;
  const stale = b.findings.filter((f) => f.stale).length + b.notAnalyzed.length, toAssist = b.assistable.length, c = b.coverage;
  const count = (k: CheckResult) => b.findings.filter((f) => f.effective === k).length;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        {(["conforme", "divergencia", "nao_localizado", "inconclusivo"] as const).map((k) => <button key={k} type="button" aria-pressed={filter === k} className={`rounded px-1 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${filter === k ? "bg-muted font-medium" : ""}`} onClick={() => setFilter(filter === k ? "todos" : k)}><strong className="tabular-nums">{count(k)}</strong> {RESULT[k].label.toLowerCase()}</button>)}
        {filter !== "todos" && <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => setFilter("todos")}>Mostrar todos</button>}
        <span className="text-muted-foreground">{c.native + c.ocr} de {c.pagesTotal} páginas lidas, {c.ocr} da imagem{c.unread ? `, ${c.unread} sem leitura` : ""}{c.acknowledged ? `, ${c.acknowledged} conferida(s) no original` : ""}</span>
        {canWrite && <span className="ml-auto flex flex-wrap gap-2">
          {toAssist > 0 && <Button size="sm" variant="outline" disabled={!!busy} title="A IA lê só os requisitos que a regra não conseguiu concluir e aponta trechos. Nada muda sem a sua conferência." onClick={() => void act("ia", () => assist.mutateAsync({ workspaceId, bidderKey: b.bidderKey, idempotencyKey: key.key }).catch((e: unknown) => { if (answered(e)) key.rotate(); throw e; }), (r) => `${r.suggested} sugestão(ões) para conferir.`).then((r) => { if (r) key.rotate(); })}>{busy === "ia" ? "Consultando a IA…" : `Pedir ajuda da IA em ${toAssist} requisito(s)`}</Button>}
          <Button size="sm" variant={stale ? "default" : "outline"} disabled={!!busy} onClick={() => void run()}>{busy === "analisar" ? "Analisando…" : stale ? `Atualizar ${stale} análise(s)` : "Analisar de novo"}</Button></span>}
      </div>
      {(["A", "B", "C", "D", "P"] as const).map((block) => { const rows = b.findings.filter((f) => f.requirement.block === block && (filter === "todos" || f.effective === filter || requirement === f.requirement.key)); return rows.length > 0 && <section key={block}><h3 className="mb-2 text-sm font-semibold">{BLOCK[block]}</h3>{rows.some((f) => fiscal.includes(f.requirement.key)) && <FiscalLater note={fiscalNote} />}
        <ul className="divide-y divide-border rounded-md border border-border">{rows.map((f) => <Finding key={`${b.bidderKey}:${f.requirement.key}:${f.findingRevision}:${f.review?.findingRevision ?? 0}`} workspaceId={workspaceId} bidderKey={b.bidderKey} row={f} canWrite={canWrite} open={requirement === f.requirement.key} onToggle={() => onRequirement(requirement === f.requirement.key ? null : f.requirement.key)} onOpen={onOpen} />)}</ul></section>; })}
      {canWrite && <DeclareFact key={b.facts.length} workspaceId={workspaceId} b={b} />}
      {b.facts.length > 0 && <section><h3 className="mb-2 text-sm font-semibold">Fatos registrados</h3><ul className="space-y-1 text-sm">{b.facts.map((f) => <li key={`${f.value.type}:${f.value.lot}`}>{FACT[f.value.type]}{f.value.lot ? ` (${f.value.lot})` : ""}, por {f.value.authority}, em {formatDate(f.value.date)}. {f.value.reference}</li>)}</ul></section>}
    </div>
  );
}
export const FACT = { habilitacao: "Habilitação declarada", inabilitacao: "Inabilitação declarada", aceitacao: "Aceitação declarada", desclassificacao: "Desclassificação declarada", diligencia_enviada: "Diligência enviada", lance_final: "Lance final informado", manifestacao_tecnica: "Manifestação técnica recebida" } as const;

/** Ato já praticado fora do sistema: aqui só se registra quem decidiu, quando e onde consta. */
function DeclareFact({ workspaceId, b }: { workspaceId: string; b: BidderState }) {
  type Kind = Exclude<keyof typeof FACT, "lance_final">;
  const [open, setOpen] = useState(false), [type, setType] = useState<Kind>("diligencia_enviada"), [lot, setLot] = useState(""), [authority, setAuthority] = useState(""), [date, setDate] = useState(""), [reference, setReference] = useState("");
  const save = judgmentApi.declareFact.useMutation(), { act, busy } = useAct(), saved = b.facts.find((f) => f.value.type === type && f.value.lot === lot.trim());
  if (!open) return <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Registrar um ato já praticado</Button>;
  return <form className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => { e.preventDefault(); void act("fato", () => save.mutateAsync({ workspaceId, expectedRevision: saved?.revision ?? 0, fact: { type, bidderKey: b.bidderKey, lot: lot.trim(), authority, date, reference, valueCents: null } }), "Ato registrado."); }}>
    <Choice id="fact" label="O que aconteceu" value={type} onChange={setType} options={(Object.keys(FACT) as (keyof typeof FACT)[]).filter((k): k is Kind => k !== "lance_final").map((k) => [k, FACT[k]] as const)} />
    <TextField id="fact-lot" label="Lote ou item a que se refere" value={lot} onChange={setLot} /><TextField id="fact-by" label="Quem praticou o ato" value={authority} onChange={setAuthority} /><TextField id="fact-date" label="Data" type="date" value={date} onChange={setDate} /><TextField id="fact-ref" label="Onde consta" placeholder="Ata da sessão, item 7" value={reference} onChange={setReference} />
    <div className="flex gap-2"><Button type="submit" variant="outline" disabled={!!busy || authority.trim().length < 3 || reference.trim().length < 3 || !date}>Registrar</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button></div></form>;
}
