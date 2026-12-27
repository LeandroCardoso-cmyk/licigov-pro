import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { judgmentApi, type CentralState, type RequirementView } from "@/components/judgment/api";
import { BLOCK, decimalOf } from "@/components/judgment/view";
import { useAct, type Target } from "./shared";

type Applicability = RequirementView["applicability"];
const shown = (r: RequirementView): string => (r.params.minQuantity ? `mínimo de ${r.params.minQuantity.replace(".", ",")} ${r.params.unit ?? ""}` : r.params.minIndex ? `índice mínimo ${r.params.minIndex.replace(".", ",")}` : r.params.minPercentOfEstimate ? `${r.params.minPercentOfEstimate.replace(".", ",")}% do valor estimado` : "");

/** Uma tela, uma confirmação: a pessoa ajusta o que precisa e confirma a lista inteira de uma vez. */
export function MatrixPanel({ state, canWrite, onOpen }: { state: CentralState; canWrite: boolean; onOpen: (t: Target) => void }) {
  const m = state.matrix, [edits, setEdits] = useState<Record<string, Partial<RequirementView>>>({}), [quantity, setQuantity] = useState<Record<string, string>>({}), [onlyDoubt, setOnlyDoubt] = useState(false);
  const build = judgmentApi.buildMatrix.useMutation(), review = judgmentApi.reviewMatrix.useMutation(), { act, busy } = useAct();
  const run = () => act("matriz", () => build.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: m?.revision ?? 0 }), (r) => `${r.requirements} requisito(s) localizado(s), ${r.toReview} para conferir.${r.diff ? ` ${r.diff.changed.length} mudou, ${r.diff.added.length} entrou, ${r.diff.removed.length} saiu.` : ""}`);
  if (!m) return <EmptyState icon={ListChecks} title="Requisitos ainda não montados" description="Envie e leia o edital em Preparação. Depois, a lista de requisitos sai dele, com a cláusula e a página de cada um." action={canWrite ? { label: "Montar requisitos do edital", onClick: () => void run() } : undefined} />;
  const list = m.value.requirements.map((r) => ({ ...r, ...edits[r.key] })), doubtful = (r: RequirementView) => r.ambiguities.length > 0 || r.applicability === "a_definir";
  const undecided = list.filter((r) => r.applicability === "a_definir").length, badQuantity = Object.values(quantity).some((q) => decimalOf(q) === null), source = (id: string) => state.documents.find((d) => d.id === id)?.fileName ?? "Edital";
  const patch = (k: string, p: Partial<RequirementView>) => setEdits((e) => ({ ...e, [k]: { ...e[k], ...p } }));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge label={m.value.reviewed ? "Conferida por uma pessoa" : "Aguardando conferência"} tone={m.value.reviewed ? "success" : "warning"} />
        <span className="text-sm text-muted-foreground">Versão {m.revision}, {list.length} requisitos, {m.toReview} com dúvida apontada.</span>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyDoubt} onChange={(e) => setOnlyDoubt(e.target.checked)} />Mostrar só os que têm dúvida</label>
        {canWrite && m.outdated && <Button size="sm" className="ml-auto" disabled={!!busy} onClick={() => void run()}>Atualizar pela nova versão do edital</Button>}
      </div>
      {m.outdated && <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">O edital mudou depois desta versão. Ao atualizar, só as análises afetadas ficam desatualizadas, e o histórico continua guardado.</p>}
      {m.value.unreadPages.length > 0 && <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">O edital tem página sem leitura ({m.value.unreadPages.map((p) => p.page).join(", ")}). A lista pode estar incompleta.</p>}
      {(["A", "B", "C", "D", "P"] as const).map((b) => {
        const rows = list.filter((r) => r.block === b && (!onlyDoubt || doubtful(m.value.requirements.find((x) => x.key === r.key)!)));
        return rows.length > 0 && <section key={b}><h3 className="mb-2 text-sm font-semibold">{BLOCK[b]}</h3>
          <ul className="divide-y divide-border rounded-md border border-border">{rows.map((r) => (
            <li key={r.key} className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="min-w-0 space-y-1"><p className="text-sm font-medium">{r.title}{shown(r) && <span className="font-normal text-muted-foreground">, {shown(r)}</span>}</p>
                <p className="text-sm text-muted-foreground">“{r.excerpt.length > 320 ? `${r.excerpt.slice(0, 320)}…` : r.excerpt}”</p>
                {r.page > 0 && <button type="button" className="text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen({ documentId: r.documentId, fileName: source(r.documentId), page: r.page })}>{r.clause ? `Item ${r.clause}, página ${r.page}` : `Página ${r.page}`}</button>}
                {r.ambiguities.map((a) => <p key={a} className="text-sm text-amber-800 dark:text-amber-200">{a}</p>)}
              </div>
              <div className="space-y-2">
                <select aria-label={`Vale para este certame: ${r.title}`} disabled={!canWrite} value={r.applicability} onChange={(e) => patch(r.key, { applicability: e.target.value as Applicability })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <option value="a_definir" disabled>Definir se vale</option><option value="aplicavel">Vale para este certame</option><option value="nao_aplicavel">Não se aplica</option></select>
                {r.kind === "atestado" && r.applicability !== "nao_aplicavel" && <>
                  <Input aria-label="Quantidade mínima exigida" disabled={!canWrite} value={quantity[r.key] ?? r.params.minQuantity?.replace(".", ",") ?? ""} placeholder="Quantidade mínima" onChange={(e) => { const t = e.target.value, d = decimalOf(t); setQuantity((q) => { const n = { ...q }; if (t.trim()) n[r.key] = t; else delete n[r.key]; return n; }); patch(r.key, { params: { ...r.params, minQuantity: d ?? undefined } }); }} />
                  <select aria-label="Soma de atestados" disabled={!canWrite} value={r.params.sumAllowed === undefined ? "" : r.params.sumAllowed ? "sim" : "nao"} onChange={(e) => patch(r.key, { params: { ...r.params, sumAllowed: e.target.value === "" ? undefined : e.target.value === "sim" } })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"><option value="">Soma de atestados: não definida</option><option value="sim">Admite somar atestados</option><option value="nao">Não admite somar</option></select></>}
              </div>
            </li>))}</ul></section>;
      })}
      {canWrite && (!m.value.reviewed || Object.keys(edits).length > 0) && <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-border bg-background py-3">
        <Button disabled={!!busy || undecided > 0 || badQuantity} onClick={() => void act("conferir", () => review.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: m.revision, requirements: list }), "Lista de requisitos registrada.").then((r) => { if (r) { setEdits({}); setQuantity({}); } })}>Registrar a lista de requisitos</Button>
        <span className="text-sm text-muted-foreground">{badQuantity ? "Confira a quantidade mínima digitada." : undecided ? `Defina se ${undecided} requisito(s) valem para este certame.` : "Você confere a lista inteira e confirma uma vez."}</span>
      </div>}
    </div>
  );
}
