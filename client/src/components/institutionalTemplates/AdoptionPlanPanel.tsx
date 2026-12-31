/**
 * DOC-MODELS §5/§6 — configuração assistida dos modelos da plataforma: recomendação pelo uso do órgão, lacunas do Perfil de Licitações,
 * preparação EM LOTE (uma confirmação) e atualização de 3 vias com decisão explícita por conflito. Nada é aprovado, publicado ou vinculado:
 * tudo nasce como rascunho e segue o fluxo normal (leitura individual completa em "Abrir").
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { makeIdempotencyKey } from "@/lib/institutionalTemplatesView";
import {
  ADOPTION_STATE_LABEL, RECOMMENDATION_LABEL, batchOutcomeLabel, batchable, effectiveSelection, profileParamsFor, suggestedSelection,
  type AdoptionPlanItemView, type BatchOutcome,
} from "@/lib/adoptionPlanView";

function ProfileGaps({ item }: { item: AdoptionPlanItemView }) {
  const params = profileParamsFor(item);
  const q = trpc.procurementProcess.licitacoesProfile.useQuery({ ...(params ?? {}), contextual: false } as never, { enabled: params !== null });
  if (!params) return null;
  const data = q.data as { status: string; summary?: { pendingCount: number } } | undefined;
  if (!data || data.status !== "READY" || !data.summary) return null;
  return data.summary.pendingCount > 0
    ? <p className="text-xs text-amber-700 dark:text-amber-400">{data.summary.pendingCount} dado(s) do órgão ainda sem valor no Perfil de Licitações (preenchidos uma vez, reutilizados em todo Edital).</p>
    : <p className="text-xs text-muted-foreground">Perfil de Licitações completo para este modelo.</p>;
}

type Conflict = { id: string; kind: string; description: string };
function UpdateDialog({ identityId, onClose }: { identityId: string; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [choices, setChoices] = useState<Record<string, "ORG" | "PLATFORM">>({});
  const [key] = useState(makeIdempotencyKey);
  const preview = trpc.institutionalTemplates.derivation.updatePreview.useQuery({ identityId });
  const prepare = trpc.institutionalTemplates.derivation.prepareUpdate.useMutation();
  const pv = preview.data as undefined | { status: string; customized: boolean; adoptedVersion: string; targetVersion: string; orgRevision: { id: string; revision: number }; conflicts: Conflict[]; applied: { id: string }[]; notices: string[] };
  const pending = (pv?.conflicts ?? []).filter((c) => !choices[c.id]).length;
  const submit = async () => {
    if (!pv) return;
    try {
      const r = await prepare.mutateAsync({ identityId, expectedOrgRevisionId: pv.orgRevision.id, resolutions: choices, confirm: true, idempotencyKey: key });
      toast.success(`Rascunho de atualização preparado (revisão ${(r as { revision: { revision: number } }).revision.revision}).`);
      await utils.institutionalTemplates.derivation.adoptionPlan.invalidate();
      onClose();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível preparar a atualização."); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Atualizar modelo para a versão nova da plataforma</DialogTitle>
          <DialogDescription>O rascunho nasce no MESMO modelo do órgão. A revisão publicada e o vínculo vigente não mudam.</DialogDescription>
        </DialogHeader>
        {preview.isLoading ? <p className="text-sm">Comparando versões…</p> : preview.error ? <p className="text-sm text-destructive">{preview.error.message}</p> : pv && (
          <div className="space-y-3 text-sm">
            <p>Versão adotada {pv.adoptedVersion} → versão nova {pv.targetVersion}. Base do órgão: revisão {pv.orgRevision.revision}{pv.customized ? " (com customizações)" : ""}.</p>
            <p>{pv.applied.length} mudança(s) aproveitada(s) sem conflito.</p>
            {pv.conflicts.length > 0 && (
              <div className="space-y-2">
                <p className="font-medium">Conflitos — escolha qual versão fica em cada trecho:</p>
                {pv.conflicts.map((c) => (
                  <fieldset key={c.id} className="rounded border p-2">
                    <legend className="px-1 text-xs text-muted-foreground">{c.id}</legend>
                    <p className="text-xs">{c.description}</p>
                    <div className="mt-1 flex gap-4">
                      {(["ORG", "PLATFORM"] as const).map((side) => (
                        <label key={side} className="flex items-center gap-1 text-xs">
                          <input type="radio" name={c.id} checked={choices[c.id] === side} onChange={() => setChoices((s) => ({ ...s, [c.id]: side }))} />
                          {side === "ORG" ? "Manter a versão do órgão" : "Usar a versão nova da plataforma"}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
            )}
            {pv.notices.map((n) => <p key={n} className="text-xs text-muted-foreground">{n}</p>)}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!pv || pv.status === "UP_TO_DATE" || pending > 0 || prepare.isPending} onClick={() => { void submit(); }}>
            {pending > 0 ? `Decida ${pending} conflito(s)` : "Preparar rascunho de atualização"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `onUseSelected` (MODEL-ONBOARDING-FAST-01): abre o resumo da adoção coordenada (preparar + disponibilizar + usar) para a seleção. */
export function AdoptionPlanPanel({ onUseSelected }: { onUseSelected?: (modelKeys: string[]) => void } = {}) {
  const utils = trpc.useUtils();
  const plan = trpc.institutionalTemplates.derivation.adoptionPlan.useQuery();
  const batch = trpc.institutionalTemplates.derivation.deriveBatch.useMutation();
  const items = useMemo(() => (plan.data ?? []) as unknown as AdoptionPlanItemView[], [plan.data]);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [results, setResults] = useState<BatchOutcome[]>([]);
  const [updating, setUpdating] = useState<string | null>(null);
  useEffect(() => { if (selected === null && items.length) setSelected(suggestedSelection(items)); }, [items, selected]);
  // P1-MO-01: plano atualizado (ex.: após adoção) ⇒ seleção reconciliada com os itens ainda elegíveis; contagem e ações usam só a efetiva.
  const sel = useMemo(() => effectiveSelection(selected ?? [], items), [selected, items]);
  useEffect(() => { if (selected !== null && sel.length !== selected.length) setSelected(sel); }, [sel, selected]);
  if (plan.isLoading || items.length === 0) return null;
  const toggle = (k: string) => setSelected(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]);
  const run = async () => {
    if (sel.length === 0 || batch.isPending) return;
    try {
      const r = await batch.mutateAsync({ modelKeys: sel, confirm: true, idempotencyKey: makeIdempotencyKey().slice(0, 60) });
      setResults(r as unknown as BatchOutcome[]);
      await utils.institutionalTemplates.derivation.adoptionPlan.invalidate();
      await utils.institutionalTemplates.catalog.list.invalidate();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível preparar os modelos."); }
  };
  return (
    <Card aria-label="Configuração assistida dos modelos">
      <CardHeader>
        <CardTitle className="text-base">Configuração assistida</CardTitle>
        <CardDescription>Sugestão pelo uso do seu órgão. Os modelos escolhidos nascem como rascunho; leitura, aprovação e disponibilização seguem o fluxo normal.</CardDescription>
      </CardHeader>
      <div className="space-y-3 p-6 pt-0">
        {items.map((i) => (
          <div key={i.package.modelKey} className="rounded border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {batchable(i) && <input type="checkbox" aria-label={`Selecionar ${i.package.displayName}`} checked={sel.includes(i.package.modelKey)} onChange={() => toggle(i.package.modelKey)} />}
              <span className="font-medium">{i.package.displayName}</span>
              <Badge variant="outline">v{i.package.version}</Badge>
              <Badge variant="secondary">{ADOPTION_STATE_LABEL[i.state]}</Badge>
              {i.recommendation && <Badge variant={i.recommendation.level === "RECOMMENDED" ? "default" : "outline"}>{RECOMMENDATION_LABEL[i.recommendation.level]}</Badge>}
            </div>
            {i.recommendation && <p className="mt-1 text-xs text-muted-foreground">{i.recommendation.evidence}</p>}
            <ProfileGaps item={i} />
            {i.notes.map((n) => <p key={n} className="text-xs text-muted-foreground">{n}</p>)}
            <div className="mt-2 flex flex-wrap gap-2">
              {i.adopted.map((a) => <Link key={a.identityId} href={`/modelos-institucionais/${a.identityId}`}><Button size="sm" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal break-all py-1.5 text-left">Abrir {a.slug}</Button></Link>)}
              {i.action === "REVIEW_UPDATE" && i.adopted.map((a) => <Button key={`u-${a.identityId}`} size="sm" onClick={() => setUpdating(a.identityId)}>Ver atualização</Button>)}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {onUseSelected && <Button disabled={sel.length === 0} onClick={() => { if (sel.length > 0) onUseSelected(sel); }}>Usar {sel.length} modelo(s) selecionado(s)…</Button>}
          <Button variant={onUseSelected ? "outline" : "default"} disabled={sel.length === 0 || batch.isPending} onClick={() => { void run(); }}>Preparar {sel.length} modelo(s) como rascunho</Button>
        </div>
        {results.length > 0 && (
          <ul className="text-xs" aria-label="Resultado da preparação">
            {results.map((r, idx) => <li key={`${r.modelKey}-${idx}`}>{r.modelKey}: {batchOutcomeLabel(r)}</li>)}
          </ul>
        )}
      </div>
      {updating && <UpdateDialog identityId={updating} onClose={() => setUpdating(null)} />}
    </Card>
  );
}
