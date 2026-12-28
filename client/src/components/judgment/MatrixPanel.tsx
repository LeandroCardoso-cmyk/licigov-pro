import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { judgmentApi, type CentralState, type RequirementView } from "@/components/judgment/api";
import { BLOCK, decimalOf, INDEX, limitText } from "@/components/judgment/view";
import { Choice, TextField, useAct, type Target } from "./shared";

type Applicability = RequirementView["applicability"];
const comma = (v: string | undefined): string => v?.replace(".", ",") ?? "";
const shown = (r: RequirementView): string => (r.params.minQuantity ? `mínimo de ${r.params.minQuantity.replace(".", ",")} ${r.params.unit ?? ""}` : r.params.indexLimits?.length ? r.params.indexLimits.map((l) => `${INDEX[l.index]} ${limitText(l)} ${l.value.replace(".", ",")}`).join("; ") : r.params.minPercentOfEstimate ? `${r.params.minPercentOfEstimate.replace(".", ",")}% do valor estimado` : "");

const SKIPPED = { sem_obrigacao: "O trecho não traz uma obrigação clara.", fora_da_secao: "Está fora do capítulo de habilitação.", limite: "A lista chegou ao limite de requisitos.", regra_geral: "É regra geral ou explica como cumprir outro item: não pede documento próprio." } as const;
type Seed = Pick<RequirementView, "excerpt" | "clause" | "page" | "documentId">;

/** Números que mudam o resultado da conferência. Apagar o campo tira o limite, e o requisito volta a depender de uma pessoa. */
function Params({ r, disabled, typed, onTyped, onParams }: { r: RequirementView; disabled: boolean; typed: Readonly<Record<string, string>>; onTyped: (field: string, t: string) => void; onParams: (p: RequirementView["params"]) => void }) {
  const box = (field: string, label: string, saved: string | undefined, set: (d: string | undefined) => RequirementView["params"]) => (
    <label key={field} className="block space-y-1"><span className="text-xs text-muted-foreground">{label}</span><Input inputMode="decimal" disabled={disabled} value={typed[`${r.key}:${field}`] ?? comma(saved)} onChange={(e) => { onTyped(field, e.target.value); onParams(set(decimalOf(e.target.value) ?? undefined)); }} /></label>);
  const limits = r.params.indexLimits ?? [];
  return <>
    {r.kind === "atestado" && <>{box("q", `Quantidade mínima${r.params.unit ? ` (${r.params.unit})` : ""}`, r.params.minQuantity, (d) => ({ ...r.params, minQuantity: d }))}
      <select aria-label="Soma de atestados" disabled={disabled} value={r.params.sumAllowed === undefined ? "" : r.params.sumAllowed ? "sim" : "nao"} onChange={(e) => onParams({ ...r.params, sumAllowed: e.target.value === "" ? undefined : e.target.value === "sim" })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"><option value="">Soma de atestados: não definida</option><option value="sim">Admite somar atestados</option><option value="nao">Não admite somar</option></select></>}
    {r.kind === "indices" && limits.map((l, i) => <div key={`i${i}`} className="space-y-1">
      {box(`i${i}`, INDEX[l.index], l.value, (d) => ({ ...r.params, indexLimits: limits.map((x, k) => (k === i && d ? { ...x, value: d } : x)) }))}
      <select aria-label={`Sentido do limite de ${INDEX[l.index]}`} disabled={disabled} value={`${l.op}:${l.strict}`} onChange={(e) => { const [op, strict] = e.target.value.split(":"); onParams({ ...r.params, indexLimits: limits.map((x, k) => (k === i ? { ...x, op: op === "min" ? "min" as const : "max" as const, strict: strict === "true" } : x)) }); }} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
        {([["min", false], ["min", true], ["max", false], ["max", true]] as const).map(([op, strict]) => <option key={`${op}:${strict}`} value={`${op}:${strict}`}>{limitText({ op, strict })}</option>)}</select></div>)}
    {r.kind === "indices" && !disabled && (["LG", "SG", "LC", "EG"] as const).some((x) => !limits.some((l) => l.index === x)) && <select aria-label="Acrescentar limite de índice" value="" onChange={(e) => { onTyped(`i${limits.length}`, ""); onParams({ ...r.params, indexLimits: [...limits, { index: e.target.value as "LG", op: e.target.value === "EG" ? "max" : "min", value: "1", strict: false }] }); }} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"><option value="" disabled>Acrescentar índice</option>{(["LG", "SG", "LC", "EG"] as const).filter((x) => !limits.some((l) => l.index === x)).map((x) => <option key={x} value={x}>{INDEX[x]}</option>)}</select>}
    {CERTIFICATES.has(r.kind) && <>{box("age", "Emitida há no máximo (dias)", r.params.maxAgeDays?.toString(), (d) => ({ ...r.params, maxAgeDays: daysOf(d) }))}{box("val", "Validade quando a certidão não diz (dias)", r.params.defaultValidityDays?.toString(), (d) => ({ ...r.params, defaultValidityDays: daysOf(d) }))}</>}
    {r.kind === "patrimonio_liquido" && box("p", "Percentual do valor estimado (%)", r.params.minPercentOfEstimate, (d) => ({ ...r.params, minPercentOfEstimate: d }))}
  </>;
}

const CERTIFICATES: ReadonlySet<string> = new Set(["cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt", "falencia"]);
const daysOf = (d: string | undefined): number | undefined => { const n = Number(d); return Number.isInteger(n) && n >= 1 && n <= 730 ? n : undefined; };
const KIND_BLOCK: Readonly<Record<string, RequirementView["block"]>> = { outro: "A", atestado: "C", acervo: "C", registro_profissional: "C", patrimonio_liquido: "D", falencia: "D", balanco: "D", indices: "D", cnd_estadual: "B", cnd_municipal: "B" };
/** Requisito que a leitura não trouxe. Entra com origem manual, e o trecho é o que a pessoa copiou do edital. */
function ManualForm({ seed, onAdd, onCancel }: { seed: Seed; onAdd: (r: Omit<RequirementView, "key">) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(""), [excerpt, setExcerpt] = useState(seed.excerpt), [clause, setClause] = useState(seed.clause), [page, setPage] = useState(seed.page ? String(seed.page) : ""), [lot, setLot] = useState(""), [block, setBlock] = useState<RequirementView["block"]>("A"), [kind, setKind] = useState<RequirementView["kind"]>("outro");
  const ready = title.trim().length >= 3 && excerpt.trim().length >= 10 && /^\d{1,5}$/.test(page) && Number(page) > 0;
  return <form className="space-y-3 rounded-md border border-border p-4" onSubmit={(e) => { e.preventDefault(); if (ready) onAdd({ kind, block, title: title.trim(), excerpt: excerpt.trim(), documentId: seed.documentId, clause: clause.trim(), page: Number(page), phase: block === "P" ? "proposta" : "habilitacao", lot: lot.trim(), applicability: "aplicavel", ambiguities: [], params: {}, origin: "manual" }); }}>
    <p className="text-sm font-semibold">Incluir requisito</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><TextField id="m-title" label="Nome do requisito" value={title} onChange={setTitle} />
      <Choice id="m-kind" label="Como conferir" value={kind} onChange={(k) => { setKind(k); setBlock(KIND_BLOCK[k] ?? "A"); }} options={[["outro", "Conferência por pessoa"], ["atestado", "Atestado de capacidade técnica"], ["acervo", "Acervo do profissional"], ["registro_profissional", "Registro no conselho profissional"], ["balanco", "Balanço patrimonial"], ["indices", "Índices contábeis"], ["patrimonio_liquido", "Patrimônio líquido ou capital mínimo"], ["falencia", "Certidão de falência"], ["cnd_estadual", "Certidão estadual"], ["cnd_municipal", "Certidão municipal"]]} />
      <Choice id="m-block" label="Grupo" value={block} onChange={setBlock} options={(Object.keys(BLOCK) as RequirementView["block"][]).map((k) => [k, BLOCK[k]] as const)} />
      <TextField id="m-clause" label="Item do edital" value={clause} onChange={setClause} /><TextField id="m-page" label="Página" inputMode="numeric" value={page} onChange={setPage} /><TextField id="m-lot" label="Lote (vazio: todos)" value={lot} onChange={setLot} /></div>
    <div className="space-y-1"><label htmlFor="m-text" className="text-xs text-muted-foreground">Texto do edital</label><Textarea id="m-text" rows={3} maxLength={2000} value={excerpt} onChange={(e) => setExcerpt(e.target.value)} /></div>
    <div className="flex gap-2"><Button type="submit" variant="outline" disabled={!ready}>Incluir na lista</Button><Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button></div></form>;
}

/** Uma tela, uma confirmação: a pessoa ajusta o que precisa e confirma a lista inteira de uma vez. */
export function MatrixPanel({ state, canWrite, onOpen }: { state: CentralState; canWrite: boolean; onOpen: (t: Target) => void }) {
  const m = state.matrix, [edits, setEdits] = useState<Record<string, Partial<RequirementView>>>({}), [typed, setTyped] = useState<Record<string, string>>({}), [onlyDoubt, setOnlyDoubt] = useState(false), [manual, setManual] = useState<readonly RequirementView[]>([]), [adding, setAdding] = useState<Seed | null>(null);
  type Build = Awaited<ReturnType<typeof build.mutateAsync>>; const [question, setQuestion] = useState<Build["question"]>(null), relate = judgmentApi.relateNotice.useMutation();
  const build = judgmentApi.buildMatrix.useMutation(), review = judgmentApi.reviewMatrix.useMutation(), { act, busy } = useAct();
  const run = () => act("matriz", async () => { const r = await build.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: m?.revision ?? 0 }); setQuestion(r.question); return r; }, (r) => r.question ? "Falta uma resposta sobre o arquivo novo." : `${r.requirements} requisito(s) localizado(s), ${r.toReview} para conferir.${r.diff ? ` ${r.diff.changed.length} mudou, ${r.diff.added.length} entrou, ${r.diff.removed.length} saiu.` : ""}`);
  const answer = (documentId: string, relation: "substitui" | "complementa", expectedRevision: number) => act("versao", () => relate.mutateAsync({ workspaceId: state.workspaceId, documentId, relation, expectedRevision }).then(() => true)).then((ok) => { if (ok) { setQuestion(null); void run(); } });
  const nameOf = (id: string) => state.documents.find((d) => d.id === id)?.fileName ?? "edital anterior";
  const versions = <>
    {question && canWrite && <div role="alertdialog" aria-label="O arquivo novo substitui o edital?" className="space-y-3 rounded-md border border-border p-4"><p className="text-sm font-semibold">O arquivo {question.fileName} substitui o edital anterior?</p>
      <p className="text-sm text-muted-foreground">Ele repete parte de {question.replaces.map((x) => x.fileName).join(", ")}, mas não dá para saber se vale no lugar dele ou se só muda alguns itens. O que já foi conferido e não mudou continua valendo nos dois casos.</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={!!busy} onClick={() => void answer(question.documentId, "substitui", question.revision)}>Substitui o edital inteiro</Button><Button size="sm" variant="outline" disabled={!!busy} onClick={() => void answer(question.documentId, "complementa", question.revision)}>Só muda alguns itens</Button></div></div>}
    {state.notices.map((n) => <p key={n.documentId} className="text-sm text-muted-foreground">{n.relation === "substitui" ? `${nameOf(n.documentId)} vale no lugar de ${n.replaces.map(nameOf).join(", ")}${n.byPerson ? "." : ", porque repete o edital inteiro."}` : `${nameOf(n.documentId)} só complementa o edital.`}{canWrite && <> <button type="button" disabled={!!busy} className="font-medium text-primary underline underline-offset-4 disabled:opacity-60" onClick={() => void answer(n.documentId, n.relation === "substitui" ? "complementa" : "substitui", n.revision)}>{n.relation === "substitui" ? "Só muda alguns itens" : "Substitui o edital inteiro"}</button></>}</p>)}
  </>;
  if (!m) return <div className="space-y-4">{versions}<EmptyState icon={ListChecks} title="Requisitos ainda não montados" description="Envie e leia o edital em Preparação. Depois, a lista de requisitos sai dele, com a cláusula e a página de cada um." action={canWrite ? { label: "Montar requisitos do edital", onClick: () => void run() } : undefined} /></div>;
  const list = [...m.value.requirements.map((r) => ({ ...r, ...edits[r.key] })), ...manual.map((r) => ({ ...r, ...edits[r.key] }))], doubtful = (r: RequirementView) => r.ambiguities.length > 0 || r.applicability === "a_definir";
  const undecided = list.filter((r) => r.applicability === "a_definir").length, badQuantity = Object.entries(typed).some(([k, q]) => (q.trim() ? decimalOf(q) === null || (/:(age|val)$/.test(k) && daysOf(decimalOf(q) ?? undefined) === undefined) : /:i\d+$/.test(k))), source = (id: string) => state.documents.find((d) => d.id === id)?.fileName ?? "Edital";
  const corrections = m.value.corrections.filter((x) => x.reach !== "nenhum"), everywhere = !m.value.corrections.length || corrections.some((x) => !x.reach || x.reach === "geral");
  const patch = (k: string, p: Partial<RequirementView>) => setEdits((e) => ({ ...e, [k]: { ...e[k], ...p } }));
  return (
    <div className="space-y-5">
      {versions}
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge label={m.value.reviewed ? "Conferida por uma pessoa" : "Aguardando conferência"} tone={m.value.reviewed ? "success" : "warning"} />
        <span className="text-sm text-muted-foreground">Versão {m.revision}, {list.length} requisitos, {m.toReview} com dúvida apontada.</span>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyDoubt} onChange={(e) => setOnlyDoubt(e.target.checked)} />Mostrar só os que têm dúvida</label>
        {canWrite && m.outdated && <Button size="sm" className="ml-auto" disabled={!!busy} onClick={() => void run()}>Atualizar pela nova versão do edital</Button>}
      </div>
      {m.outdated && <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">O edital mudou depois desta versão. Ao atualizar, só as análises afetadas ficam desatualizadas, e o histórico continua guardado.</p>}
      {corrections.length > 0 && !m.value.reviewed && <div role="status" className="space-y-1 rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"><p className="font-medium">{everywhere ? "Não dá para dizer o que algum trecho da retificação alcança. Até você ler e registrar a lista, nenhum requisito sai como conforme." : "A retificação alcança só os itens indicados. Ajuste esses requisitos e registre a lista; os demais continuam como estavam."}</p>{corrections.map((x, i) => <p key={i}>“{x.excerpt}” <button type="button" className="font-medium underline underline-offset-4" onClick={() => onOpen({ documentId: x.documentId, fileName: source(x.documentId), page: x.page })}>Ver a página {x.page}</button></p>)}</div>}
      {state.documents.some((d) => d.status === "cancelado" && !d.superseded && (d.role === "instrumento" || d.role === "retificacao")) && <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">Há edital ou retificação deixado de fora, com a leitura cancelada. A lista e as análises não consideram esse arquivo.</p>}
      {m.value.unreadPages.length > 0 && <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">O edital tem página sem leitura ({m.value.unreadPages.map((p) => p.page).join(", ")}). A lista pode estar incompleta.</p>}
      {(["A", "B", "C", "D", "P"] as const).map((b) => {
        const rows = list.filter((r) => r.block === b && (!onlyDoubt || doubtful(m.value.requirements.find((x) => x.key === r.key) ?? r)));
        return rows.length > 0 && <section key={b}><h3 className="mb-2 text-sm font-semibold">{BLOCK[b]}</h3>
          <ul className="divide-y divide-border rounded-md border border-border">{rows.map((r) => (
            <li key={r.key} className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="min-w-0 space-y-1"><p className="text-sm font-medium">{r.title}{r.lot && <span className="font-normal text-muted-foreground">, {r.lot}</span>}{shown(r) && <span className="font-normal text-muted-foreground">, {shown(r)}</span>}</p>
                <p className="text-sm text-muted-foreground">“{r.excerpt.length > 320 ? `${r.excerpt.slice(0, 320)}…` : r.excerpt}”</p>
                {r.page > 0 && <button type="button" className="text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen({ documentId: r.documentId, fileName: source(r.documentId), page: r.page })}>{r.clause ? `Item ${r.clause}, página ${r.page}` : `Página ${r.page}`}</button>}
                {r.ambiguities.map((a) => <p key={a} className="text-sm text-amber-800 dark:text-amber-200">{a}</p>)}
              </div>
              <div className="space-y-2">
                <select aria-label={`Vale para este certame: ${r.title}`} disabled={!canWrite} value={r.applicability} onChange={(e) => patch(r.key, { applicability: e.target.value as Applicability })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <option value="a_definir" disabled>Definir se vale</option><option value="aplicavel">Vale para este certame</option><option value="nao_aplicavel">Não se aplica</option></select>
                {r.applicability !== "nao_aplicavel" && <Params r={r} disabled={!canWrite} typed={typed} onTyped={(field, t) => setTyped((x) => ({ ...x, [`${r.key}:${field}`]: t }))} onParams={(params) => patch(r.key, { params })} />}
              </div>
            </li>))}</ul></section>;
      })}
      {m.value.skipped.length > 0 && <details className="rounded-md border border-border p-3"><summary className="cursor-pointer text-sm font-medium">{m.value.skipped.length} trecho(s) do edital que não entraram na lista</summary>
        <ul className="mt-3 divide-y divide-border">{m.value.skipped.map((x, i) => <li key={i} className="flex flex-wrap items-start gap-3 py-2 text-sm"><div className="min-w-0 flex-1"><p className="text-muted-foreground">“{x.excerpt}”</p><p className="text-xs text-muted-foreground">{SKIPPED[x.reason]}</p><button type="button" className="text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen({ documentId: x.documentId, fileName: source(x.documentId), page: x.page })}>{x.clause ? `Item ${x.clause}, página ${x.page}` : `Página ${x.page}`}</button></div>{canWrite && <Button size="sm" variant="outline" onClick={() => setAdding({ excerpt: x.excerpt, clause: x.clause, page: x.page, documentId: x.documentId })}>Incluir na lista</Button>}</li>)}</ul></details>}
      {canWrite && !adding && <Button size="sm" variant="outline" onClick={() => setAdding({ excerpt: "", clause: "", page: 0, documentId: m.value.sources[0]?.documentId ?? "" })}>Incluir requisito que faltou</Button>}
      {adding && <ManualForm key={`${adding.documentId}:${adding.clause}:${adding.page}`} seed={adding} onCancel={() => setAdding(null)} onAdd={(r) => { const last = Math.max(m.value.lastKey, ...manual.map((x) => Number(x.key.slice(2)))); setManual((x) => [...x, { ...r, key: `R-${String(last + 1).padStart(3, "0")}` }]); setAdding(null); }} />}
      {canWrite && (!m.value.reviewed || Object.keys(edits).length > 0 || manual.length > 0) && <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-border bg-background py-3">
        <Button disabled={!!busy || undecided > 0 || badQuantity} onClick={() => void act("conferir", () => review.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: m.revision, requirements: list }), "Lista de requisitos registrada.").then((r) => { if (r) { setEdits({}); setTyped({}); setManual([]); } })}>Registrar a lista de requisitos</Button>
        <span className="text-sm text-muted-foreground">{badQuantity ? "Confira os números digitados." : undecided ? `Defina se ${undecided} requisito(s) valem para este certame.` : "Você confere a lista inteira e confirma uma vez."}</span>
      </div>}
    </div>
  );
}
