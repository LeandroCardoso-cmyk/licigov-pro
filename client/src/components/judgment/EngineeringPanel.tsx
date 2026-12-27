import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/Section";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { formatCentsAsReaisInput } from "@shared/moneyInput";
import { judgmentApi, type BidderState, type CentralState, type ItemPreview } from "@/components/judgment/api";
import { decimalOf, readSchedule } from "@/components/judgment/view";
import type { BdiParts, CurvePoint } from "../../../../server/domain/bidJudgment/engineering";
import { money, SEVERITY, useItemPreview, type Stage } from "./ProposalPanel";
import { Choice, TextField, useAct } from "./shared";

const PARTS: readonly (readonly [keyof BdiParts, string])[] = [["ac", "Administração central"], ["s", "Seguros"], ["r", "Riscos"], ["g", "Garantias"], ["df", "Despesas financeiras"], ["l", "Lucro"], ["t", "Tributos"]];
const brl = (v: string | null | undefined): string => v?.replace(".", ",") ?? "";

function SheetForm({ state, b, reference, onDone }: { state: CentralState; b: BidderState; reference: boolean; onDone: () => void }) {
  const saved = reference ? state.engineeringReference : b.engineeringInput, v = saved?.value, key = reference ? "" : b.bidderKey, roles = reference ? ["orcamento", "termo_referencia", "instrumento", "retificacao"] : ["planilha", "proposta_ajustada", "proposta"];
  const docs = state.documents.filter((d) => d.bidderKey === key && !d.superseded && d.status === "lido" && roles.includes(d.role)), [documentId, setDocumentId] = useState(docs[0]?.id ?? ""), [pasted, setPasted] = useState("");
  const chosen = docs.find((d) => d.id === documentId), stage: Stage = reference ? "referencia" : chosen?.role === "proposta" ? "inicial" : "ajustada", { preview, load, clear } = useItemPreview(state.workspaceId, stage, key);
  const [bdi, setBdi] = useState(brl(v?.bdiPercent)), [hour, setHour] = useState(brl(v?.chargesHourPercent)), [month, setMonth] = useState(brl(v?.chargesMonthPercent)), [parts, setParts] = useState<Record<string, string>>(Object.fromEntries(PARTS.map(([k]) => [k, brl(v?.bdiParts?.[k])])));
  const [priceBase, setPriceBase] = useState(v?.priceBase ?? ""), [taxRegime, setTaxRegime] = useState<"" | "desonerado" | "nao_desonerado">(v?.taxRegime ?? "");
  const [schedule, setSchedule] = useState(v?.schedule?.rows.map((r) => [r.name, ...r.values.map((c) => formatCentsAsReaisInput(c))].join("; ")).join("\n") ?? "");
  const save = judgmentApi.saveEngineering.useMutation(), { act, busy } = useAct(), table = readSchedule(schedule), partValues = PARTS.map(([k]) => decimalOf(parts[k])), someParts = Object.values(parts).some((x) => x.trim());
  const problem = [bdi, hour, month].some((x) => x.trim() && decimalOf(x) === null) ? "Confira os percentuais." : someParts && partValues.some((x) => x === null) ? "Preencha todas as parcelas do BDI (use 0 quando não houver)." : schedule.trim() && !table.rows.length ? "O cronograma não foi entendido." : "";
  const lines = preview?.data.lines ?? v?.lines ?? [];
  return (
    <div className="space-y-4 rounded-md border border-border p-4">
      <p className="text-sm font-semibold">{reference ? "Orçamento de referência" : "Planilha do licitante"}</p>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end"><Choice id="sheet" label="De onde vem a planilha" value={documentId} onChange={(x) => { setDocumentId(x); clear(); }} options={[...docs.map((d) => [d.id, d.fileName] as const), ["", "Vou colar a planilha"]]} /><Button variant="outline" disabled={!!busy || (!documentId && !pasted.trim())} onClick={() => void act("ler", () => load(documentId, pasted), (r) => `${r.lines.length} linha(s) lida(s).`)}>Ler planilha</Button></div>
      {!documentId && <Textarea aria-label="Planilha colada" rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Cole a planilha com a linha de cabeçalho" />}
      {preview?.data.notes.map((n) => <p key={n} className="text-sm text-amber-800 dark:text-amber-200">{n}</p>)}
      {lines.length > 0 && <LinesTable lines={lines} />}
      <div className="grid gap-3 sm:grid-cols-3"><TextField id="bdi" label="BDI declarado (%)" value={bdi} onChange={setBdi} /><TextField id="ch" label="Encargos sociais, horista (%)" value={hour} onChange={setHour} /><TextField id="cm" label="Encargos sociais, mensalista (%)" value={month} onChange={setMonth} /><TextField id="base" label="Data-base dos preços" placeholder="SINAPI 09/2026" value={priceBase} onChange={setPriceBase} /><Choice id="regime" label="Regime da contribuição previdenciária" value={taxRegime} onChange={setTaxRegime} options={[["", "Não informado"], ["desonerado", "Desonerado"], ["nao_desonerado", "Não desonerado"]]} /></div>
      <fieldset className="grid gap-3 sm:grid-cols-4 lg:grid-cols-7"><legend className="mb-1 text-xs text-muted-foreground">Parcelas do BDI, se informadas (%)</legend>{PARTS.map(([k, l]) => <TextField key={k} id={`bdi-${k}`} label={l} value={parts[k]} onChange={(x) => setParts({ ...parts, [k]: x })} />)}</fieldset>
      <div className="space-y-1"><label htmlFor="schedule" className="text-xs text-muted-foreground">Cronograma físico-financeiro: uma etapa por linha, com o valor de cada mês</label><Textarea id="schedule" rows={4} value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder={"Serviços preliminares; 10.000,00; 5.000,00\nPavimentação; 0,00; 80.000,00"} />{schedule.trim() && <p className="text-xs text-muted-foreground">{table.rows.length} etapa(s) e {table.rows[0]?.values.length ?? 0} mês(es) lidos{table.ignored ? `; ${table.ignored} linha(s) de título ou total ignorada(s)` : ""}.</p>}</div>
      <div className="flex items-center gap-2"><Button disabled={!!busy || !!problem || (!lines.length && !table.rows.length)} onClick={() => void act("planilha", () => save.mutateAsync({ workspaceId: state.workspaceId, bidderKey: key, expectedRevision: saved?.revision ?? 0, value: { lines, declaredTotalCents: preview ? preview.data.declaredTotalCents : (v?.declaredTotalCents ?? null), bdiPercent: decimalOf(bdi), bdiParts: someParts ? (Object.fromEntries(PARTS.map(([k], i) => [k, partValues[i]])) as BdiParts) : null, chargesHourPercent: decimalOf(hour), chargesMonthPercent: decimalOf(month), schedule: table.rows.length ? { rows: table.rows } : null, priceBase, taxRegime } }).then(() => true), "Planilha gravada.").then((r) => { if (r) onDone(); })}>Usar estes dados</Button><Button variant="ghost" onClick={onDone}>Cancelar</Button>{problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}</div>
    </div>
  );
}

function LinesTable({ lines }: { lines: ItemPreview["lines"] }) {
  return <div className="max-h-80 overflow-auto rounded-md border border-border"><table className="w-full text-sm"><thead className="sticky top-0 bg-muted text-left text-xs"><tr>{["Item", "Descrição", "Unid.", "Quantidade", "Custo", "Preço com BDI", "Total"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-border">{lines.map((l, k) => <tr key={k} className={l.isGroup ? "bg-muted/50 font-medium" : ""}><td className="px-3 py-1.5">{l.code}</td><td className="min-w-48 px-3 py-1.5">{l.description}{l.isGroup ? " (etapa)" : ""}</td><td className="px-3 py-1.5">{l.unit}</td>{(l.isGroup ? ["", "", "", l.totalCents === null ? "" : money(l.totalCents)] : [l.quantity?.replace(".", ",") ?? "não lida", l.costCents === null ? "" : money(l.costCents), money(l.priceCents), money(l.totalCents)]).map((x, i) => <td key={i} className="px-3 py-1.5 text-right tabular-nums">{x}</td>)}</tr>)}</tbody></table></div>;
}

/** Curvas acumuladas em percentual do próprio total: assim, totais diferentes são comparáveis mês a mês. */
function Curve({ curve }: { curve: readonly CurvePoint[] }) {
  const W = 640, H = 200, x = (i: number) => 36 + (i * (W - 48)) / Math.max(1, curve.length), y = (p: string) => H - 24 - (Number(p) / 100) * (H - 40);
  const path = (pick: (c: CurvePoint) => string | null) => `M${x(0)},${y("0")}${curve.map((c, i) => { const v = pick(c); return v === null ? "" : `L${x(i + 1)},${y(v)}`; }).join("")}`;
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]"><figure><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Percentual acumulado por mês: licitante e referência" className="w-full text-foreground">
    {["0", "50", "100"].map((p) => <g key={p}><line x1={36} x2={W - 12} y1={y(p)} y2={y(p)} stroke="currentColor" strokeOpacity={0.15} /><text x={30} y={y(p) + 4} textAnchor="end" fontSize={11} fill="currentColor" fillOpacity={0.7}>{p}%</text></g>)}
    {curve.map((c, i) => (curve.length <= 24 || i % 3 === 0) && <text key={c.period} x={x(i + 1)} y={H - 6} textAnchor="middle" fontSize={11} fill="currentColor" fillOpacity={0.7}>{c.period}</text>)}
    {curve[0]?.referencePercent !== null && <path d={path((c) => c.referencePercent)} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={2} strokeDasharray="6 4" />}<path d={path((c) => c.proposalPercent)} fill="none" stroke="var(--primary)" strokeWidth={2.5} /></svg>
    <figcaption className="text-xs text-muted-foreground">Linha cheia: licitante. Linha tracejada: orçamento de referência. Eixo horizontal em meses.</figcaption></figure>
    <table className="self-start text-sm"><thead className="text-xs text-muted-foreground"><tr>{["Mês", "Licitante", "Referência", "Diferença"].map((h) => <th key={h} className="px-2 py-1 text-right font-medium">{h}</th>)}</tr></thead><tbody className="divide-y divide-border tabular-nums">{curve.map((c) => <tr key={c.period}><td className="px-2 py-1 text-right">{c.period}</td><td className="px-2 py-1 text-right">{brl(c.proposalPercent)}%</td><td className="px-2 py-1 text-right">{c.referencePercent === null ? "" : `${brl(c.referencePercent)}%`}</td><td className="px-2 py-1 text-right">{c.deviationPp === null ? "" : `${brl(c.deviationPp)} p.p.`}</td></tr>)}</tbody></table></div>;
}

export function EngineeringPanel({ state, b, canWrite }: { state: CentralState; b: BidderState; canWrite: boolean }) {
  const [editing, setEditing] = useState<"referencia" | "licitante" | null>(null), e = b.engineering;
  return (
    <div className="space-y-8">
      <Section title="Planilhas" description="Para obras e serviços de engenharia: fechamento, BDI, encargos e cronograma.">
        <div className="grid gap-3 md:grid-cols-2">{([["referencia", "Orçamento de referência", state.engineeringReference], ["licitante", "Planilha do licitante", b.engineeringInput]] as const).map(([k, l, s]) => <div key={k} className="flex items-center justify-between gap-3 rounded-md border border-border p-3"><div><p className="text-sm font-medium">{l}</p><p className="text-xs text-muted-foreground">{s ? `${s.value.lines.length} linha(s), ${s.value.schedule ? "com" : "sem"} cronograma, versão ${s.revision}` : "Não informado"}</p></div>{canWrite && <Button size="sm" variant="outline" onClick={() => setEditing(editing === k ? null : k)}>{s ? "Alterar" : "Informar"}</Button>}</div>)}</div>
        {editing && <div className="mt-4"><SheetForm key={`${editing}:${b.bidderKey}`} state={state} b={b} reference={editing === "referencia"} onDone={() => setEditing(null)} /></div>}
      </Section>
      {e && <Section title="Contas e pontos de atenção" description="As contas são exatas; a conclusão é da área técnica.">
        <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-2 text-sm"><div><dt className="text-xs text-muted-foreground">Licitante</dt><dd className="font-medium tabular-nums">{money(e.totals.proposalCents)}</dd></div><div><dt className="text-xs text-muted-foreground">Referência</dt><dd className="font-medium tabular-nums">{money(e.totals.referenceCents)}</dd></div>{e.totals.ratioPercent !== null && <div><dt className="text-xs text-muted-foreground">Proposta sobre a referência</dt><dd className="font-medium tabular-nums">{brl(e.totals.ratioPercent)}%</dd></div>}{e.bdi.computedPercent !== null && <div><dt className="text-xs text-muted-foreground">BDI pelas parcelas (fórmula a conferir pela área técnica)</dt><dd className="font-medium tabular-nums">{brl(e.bdi.computedPercent)}%</dd></div>}</dl>
        <ul className="divide-y divide-border rounded-md border border-border empty:hidden">{e.points.map((p) => <li key={p.code} className="flex flex-wrap items-start gap-x-3 gap-y-1 p-3 text-sm"><StatusBadge label={SEVERITY[p.severity].label} tone={SEVERITY[p.severity].tone} /><div className="min-w-0 flex-1"><p className="font-medium">{p.area}</p><p>{p.message}</p>{p.basis && <p className="text-xs text-muted-foreground">{p.basis}</p>}</div></li>)}</ul>
        <p className="mt-3 text-sm font-medium">{e.recommendation}</p></Section>}
      {e && e.curve.length > 0 && <Section title="Cronograma comparado"><Curve curve={e.curve} /></Section>}
    </div>
  );
}
