import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/Section";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { formatCentsBRL } from "@shared/money";
import { formatCentsAsReaisInput } from "@shared/moneyInput";
import { judgmentApi, type BidderState, type CentralState, type ItemPreview } from "@/components/judgment/api";
import { byFitness, centsOf, sureValue } from "@/components/judgment/view";
import type { DocumentRole } from "../../../../server/domain/bidJudgment/types";
import { Choice, FactHint, TextField, useAct, type Target } from "./shared";

export type Stage = "referencia" | "inicial" | "ajustada";
const STAGE: Readonly<Record<Stage, string>> = { referencia: "Referência do certame", inicial: "Proposta inicial", ajustada: "Proposta ajustada" };
/** Do tipo mais próprio para o menos próprio: o primeiro é o sugerido. */
const ROLES: Readonly<Record<Stage, readonly DocumentRole[]>> = { referencia: ["orcamento", "termo_referencia", "instrumento", "retificacao"], inicial: ["proposta", "planilha"], ajustada: ["proposta_ajustada", "planilha"] };
export const SEVERITY = { divergencia: { label: "Divergência", tone: "danger" }, risco: { label: "Risco", tone: "warning" }, conferir: { label: "Conferir", tone: "warning" }, informacao: { label: "Informação", tone: "neutral" } } as const;
export const money = (c: number | null | undefined): string => (c === null || c === undefined ? "não consta" : formatCentsBRL(c));
const whole = (t: string): number | null => (/^\d{1,4}$/.test(t.trim()) ? Number(t) : null);

/** Lê a tabela do documento ou a colada, mostra o que entendeu e só grava depois de a pessoa ver as linhas. */
export function useItemPreview(workspaceId: string, stage: Stage, bidderKey: string) {
  const [preview, setPreview] = useState<{ data: ItemPreview; documentId: string } | null>(null), m = judgmentApi.previewItems.useMutation();
  const load = async (documentId: string, pasted: string) => { const data = await m.mutateAsync({ workspaceId, stage, bidderKey, documentId: documentId || null, pasted: documentId ? null : pasted }); setPreview({ data, documentId }); return data; };
  return { preview, load, clear: () => setPreview(null) };
}
export function ItemsTable({ items }: { items: ItemPreview["items"] }) {
  return <div className="max-h-80 overflow-auto rounded-md border border-border"><table className="w-full text-sm"><thead className="sticky top-0 bg-muted text-left text-xs"><tr>{["Item", "Descrição", "Unid.", "Quantidade", "Unitário", "Total", "Marca e modelo"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-border">{items.map((i, k) => <tr key={k}><td className="px-3 py-1.5">{i.lot ? `${i.lot}, ` : ""}{i.number}</td><td className="min-w-48 px-3 py-1.5">{i.description}</td><td className="px-3 py-1.5">{i.unit}</td><td className="px-3 py-1.5 text-right tabular-nums">{i.quantity?.replace(".", ",") ?? "não lida"}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(i.unitCents)}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(i.totalCents)}</td><td className="px-3 py-1.5">{[i.brand, i.model].filter(Boolean).join(", ")}</td></tr>)}</tbody></table></div>;
}

/** Primeira abertura: lê sozinho o arquivo sugerido. A pessoa vê as linhas antes de gravar e pode trocar o arquivo. */
export function useFirstRead(ready: boolean, read: () => void) { const done = useRef(false); useEffect(() => { if (ready && !done.current) { done.current = true; read(); } }); }

function StageForm({ state, b, stage, onDone, onOpen }: { state: CentralState; b: BidderState; stage: Stage; onDone: () => void; onOpen: (t: Target) => void }) {
  const key = stage === "referencia" ? "" : b.bidderKey, saved = stage === "referencia" ? state.reference : b.proposals[stage], docs = byFitness(state.documents.filter((d) => d.bidderKey === key && !d.superseded && d.status === "lido"), ROLES[stage]);
  const [documentId, setDocumentId] = useState(docs[0]?.id ?? ""), [pasted, setPasted] = useState(""), t = saved?.value.terms;
  const [typed, setTyped] = useState<Partial<Record<"processNumber" | "delivery" | "warranty" | "validity" | "packaging", string>>>({}), [typedTotal, setTotal] = useState<string | null>(null);
  const { preview, load, clear } = useItemPreview(state.workspaceId, stage, key), save = judgmentApi.saveProposal.useMutation(), { act, busy } = useAct();
  const read = () => void act("ler", () => load(documentId, pasted), (r) => `${r.items.length} item(ns) lido(s).`);
  useFirstRead(!!documentId && !saved, read);
  // O que a pessoa digitou vale primeiro; depois, o que está gravado; por fim, o que o arquivo diz sem dúvida.
  const total = typedTotal ?? formatCentsAsReaisInput(preview ? preview.data.declaredTotalCents ?? (preview.documentId ? null : saved?.value.declaredTotalCents) : saved?.value.declaredTotalCents);
  const sure = <T,>(x: Parameters<typeof sureValue<T>>[0]) => (saved ? undefined : sureValue(x)), found = preview?.data.terms, terms = { processNumber: t?.processNumber || (sure(found?.processNumber) ?? ""), delivery: (t?.deliveryDays ?? sure(found?.deliveryDays))?.toString() ?? "", warranty: (t?.warrantyMonths ?? sure(found?.warrantyMonths))?.toString() ?? "", validity: (t?.validityDays ?? sure(found?.validityDays))?.toString() ?? "", packaging: t?.packaging ?? "", ...typed };
  const setTerms = (x: typeof typed) => setTyped((y) => ({ ...y, ...x })), days = (x: number) => `${x} dias`;
  const items = preview?.data.items ?? saved?.value.items ?? [], badTotal = !!total.trim() && centsOf(total) === null;
  return (
    <div className="space-y-4 rounded-md border border-border p-4">
      <p className="text-sm font-semibold">{STAGE[stage]}</p>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <Choice id={`doc-${stage}`} label="De onde vêm os itens" value={documentId} onChange={(v) => { setDocumentId(v); clear(); setTotal(null); }} options={[...docs.map((d) => [d.id, d.fileName] as const), ["", "Vou colar a tabela"]]} />
        <Button variant="outline" disabled={!!busy || (!documentId && !pasted.trim())} onClick={read}>Ler itens</Button></div>
      {!documentId && <Textarea aria-label="Tabela colada" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Cole aqui a tabela da planilha, com a linha de cabeçalho (Item, Descrição, Unidade, Quantidade, Valor unitário, Valor total)" />}
      {preview?.data.notes.map((n) => <p key={n} className="text-sm text-amber-800 dark:text-amber-200">{n}</p>)}
      {items.length > 0 && <ItemsTable items={items} />}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="space-y-1"><TextField id={`n-${stage}`} label="Nº do certame citado" value={terms.processNumber} onChange={(v) => setTerms({ processNumber: v })} /><FactHint fact={found?.processNumber} current={terms.processNumber || null} show={(x) => x} onUse={(x) => setTerms({ processNumber: x })} onOpen={onOpen} /></div>
        <div className="space-y-1"><TextField id={`d-${stage}`} label="Entrega (dias)" inputMode="numeric" value={terms.delivery} onChange={(v) => setTerms({ delivery: v })} /><FactHint fact={found?.deliveryDays} current={whole(terms.delivery)} show={days} onUse={(x) => setTerms({ delivery: String(x) })} onOpen={onOpen} /></div>
        <div className="space-y-1"><TextField id={`w-${stage}`} label="Garantia (meses)" inputMode="numeric" value={terms.warranty} onChange={(v) => setTerms({ warranty: v })} /><FactHint fact={found?.warrantyMonths} current={whole(terms.warranty)} show={(x) => `${x} meses`} onUse={(x) => setTerms({ warranty: String(x) })} onOpen={onOpen} /></div>
        <div className="space-y-1"><TextField id={`v-${stage}`} label="Validade (dias)" inputMode="numeric" value={terms.validity} onChange={(v) => setTerms({ validity: v })} /><FactHint fact={found?.validityDays} current={whole(terms.validity)} show={days} onUse={(x) => setTerms({ validity: String(x) })} onOpen={onOpen} /></div>
        <TextField id={`p-${stage}`} label="Embalagem" value={terms.packaging} onChange={(v) => setTerms({ packaging: v })} />
        <TextField id={`t-${stage}`} label="Total declarado (R$)" inputMode="decimal" value={total} onChange={setTotal} />
      </div>
      <div className="flex gap-2"><Button disabled={!!busy || !items.length || badTotal} onClick={() => void act("proposta", () => save.mutateAsync({ workspaceId: state.workspaceId, stage, bidderKey: key, expectedRevision: saved?.revision ?? 0, value: { items, terms: { processNumber: terms.processNumber, deliveryDays: whole(terms.delivery), warrantyMonths: whole(terms.warranty), validityDays: whole(terms.validity), packaging: terms.packaging }, declaredTotalCents: total.trim() ? centsOf(total) : null, lotTotals: preview?.data.lotTotals ?? saved?.value.lotTotals ?? [], origin: preview && !preview.documentId ? "digitado" : (preview ? "importado" : saved!.value.origin), sourceDocumentId: preview ? preview.documentId : (saved?.value.sourceDocumentId ?? ""), notes: preview?.data.notes ?? saved?.value.notes ?? [] } }).then(() => true), `${STAGE[stage]} gravada.`).then((r) => { if (r) onDone(); })}>Usar estes dados</Button><Button variant="ghost" onClick={onDone}>Cancelar</Button>{badTotal && <p role="alert" className="self-center text-sm text-destructive">Confira o total declarado.</p>}</div>
    </div>
  );
}

function FinalBid({ state, b }: { state: CentralState; b: BidderState }) {
  const saved = b.facts.find((f) => f.value.type === "lance_final" && !f.value.lot), [value, setValue] = useState(formatCentsAsReaisInput(saved?.value.valueCents)), [authority, setAuthority] = useState(saved?.value.authority ?? ""), [date, setDate] = useState(saved?.value.date ?? ""), [reference, setReference] = useState(saved?.value.reference ?? "");
  const save = judgmentApi.declareFact.useMutation(), { act, busy } = useAct(), cents = centsOf(value);
  return <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => { e.preventDefault(); void act("lance", () => save.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: saved?.revision ?? 0, fact: { type: "lance_final", bidderKey: b.bidderKey, lot: "", authority, date, reference, valueCents: cents } }), "Lance final registrado."); }}>
    <TextField id="bid" label="Lance final (R$)" inputMode="decimal" value={value} onChange={setValue} /><TextField id="bid-by" label="Registrado na sessão por" value={authority} onChange={setAuthority} /><TextField id="bid-date" label="Data" type="date" value={date} onChange={setDate} /><TextField id="bid-ref" label="Onde consta" placeholder="Ata da sessão, item 4" value={reference} onChange={setReference} />
    <Button type="submit" variant="outline" disabled={!!busy || cents === null || authority.trim().length < 3 || reference.trim().length < 3 || !date}>Registrar lance</Button></form>;
}

export function ProposalPanel({ onSheet, state, b, canWrite, onOpen }: { onSheet: () => void; state: CentralState; b: BidderState; canWrite: boolean; onOpen: (t: Target) => void }) {
  const [editing, setEditing] = useState<Stage | null>(null), c = b.comparison, saved = { referencia: state.reference, inicial: b.proposals.inicial, ajustada: b.proposals.ajustada };
  return (
    <div className="space-y-8">
      <Section title="O que está sendo comparado" description="O preço unitário, a quantidade e a marca são lidos do documento; você confere antes de gravar.">
        <div className="grid gap-3 md:grid-cols-3">{(Object.keys(STAGE) as Stage[]).map((s) => <div key={s} className="flex items-center justify-between gap-3 rounded-md border border-border p-3"><div><p className="text-sm font-medium">{STAGE[s]}</p><p className="text-xs text-muted-foreground">{saved[s] ? `${saved[s]!.value.items.length} item(ns), versão ${saved[s]!.revision}` : "Não informada"}</p></div>{canWrite && <Button size="sm" variant="outline" onClick={() => setEditing(editing === s ? null : s)}>{saved[s] ? "Alterar" : "Informar"}</Button>}</div>)}</div>
        {editing && <div className="mt-4"><StageForm key={`${b.bidderKey}:${editing}:${saved[editing]?.revision ?? 0}`} state={state} b={b} stage={editing} onOpen={onOpen} onDone={() => setEditing(null)} /></div>}
      </Section>
      {state.settings.value.engineeringWork && <p className="text-sm text-muted-foreground">Obra ou serviço de engenharia: o julgamento da proposta inclui a planilha, o BDI e o cronograma. <button type="button" className="font-medium text-primary underline underline-offset-4" onClick={onSheet}>Abrir planilha e cronograma</button></p>}
      {canWrite && <Section title="Lance final" description="Informado a partir da ata ou da plataforma. O sistema não dá lances nem aceita proposta."><FinalBid key={`${b.bidderKey}:${b.facts.length}`} state={state} b={b} /></Section>}
      {c && <Section title="Diferenças encontradas" description="Diferença não é desclassificação: cada ponto traz os dois valores para você avaliar.">
        <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">{([["Referência", c.totals.referenceCents], ["Inicial", c.totals.initialCents], ["Ajustada", c.totals.adjustedCents], ["Lance final", c.totals.finalBidCents]] as const).map(([l, v]) => <div key={l}><dt className="text-xs text-muted-foreground">{l}</dt><dd className="font-medium tabular-nums">{money(v)}</dd></div>)}</dl>
        {!c.points.length && <p className="text-sm text-muted-foreground">Nenhuma diferença nos dados informados.</p>}
        <ul className="divide-y divide-border rounded-md border border-border empty:hidden">{c.points.map((p) => <li key={p.code} className="flex flex-wrap items-start gap-x-3 gap-y-1 p-3 text-sm"><StatusBadge label={SEVERITY[p.severity].label} tone={SEVERITY[p.severity].tone} /><div className="min-w-0 flex-1"><p className="font-medium">{p.item}, {p.field.toLowerCase()}</p><p className="text-muted-foreground">{p.message}</p></div></li>)}</ul></Section>}
    </div>
  );
}
