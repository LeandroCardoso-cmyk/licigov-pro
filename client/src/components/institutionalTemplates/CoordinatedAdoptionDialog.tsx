/**
 * MODEL-ONBOARDING-FAST-01 — confirmação ÚNICA da adoção coordenada: resumo (prévia somente leitura, com digest) → um clique executa só o que foi
 * mostrado. Abrir o diálogo não escreve nada; prévia desatualizada é recusada pelo servidor e a pessoa vê o resumo novo.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { makeIdempotencyKey } from "@/lib/institutionalTemplatesView";
import {
  PREVIEW_STATE_LABEL, confirmLabel, coordinatedOutcomeLabel, effectLabel, normalizeEffects, previewConfirmable,
  type AdoptionEffects, type CoordinatedOutcome,
} from "@/lib/modelOnboarding";

type PreviewItem = { modelKey: string; displayName: string; version: string; state: string; plannedEffects: string[]; blockers: { code: string; message: string }[] };
type Preview = { digest: string; items: PreviewItem[] };

export function CoordinatedAdoptionDialog({ modelKeys, allowed, onClose }: { modelKeys: readonly string[]; allowed: AdoptionEffects; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [wanted, setWanted] = useState<AdoptionEffects>({ makeAvailable: allowed.makeAvailable, bind: allowed.bind });
  const effects = useMemo(() => normalizeEffects(wanted, allowed), [wanted, allowed]);
  const [key, setKey] = useState(makeIdempotencyKey);
  const [results, setResults] = useState<CoordinatedOutcome[] | null>(null);
  const preview = trpc.institutionalTemplates.derivation.adoptionPreview.useQuery({ modelKeys: [...modelKeys], effects }, { enabled: modelKeys.length > 0 && results === null });
  const adopt = trpc.institutionalTemplates.derivation.adoptCoordinated.useMutation();
  const pv = preview.data as unknown as Preview | undefined;
  // P1-MO-01: resumo em carregamento/atualização (cache anterior em tela) ou com erro NÃO é confirmável — no botão e no handler.
  const refreshing = preview.isLoading || preview.isFetching === true;
  const confirmable = previewConfirmable({ hasPreview: !!pv, isFetching: refreshing, hasError: !!preview.error, isPending: adopt.isPending, done: results !== null, items: pv?.items ?? [] });
  const submit = async () => {
    if (!pv || !confirmable) return;
    try {
      const r = await adopt.mutateAsync({ modelKeys: [...modelKeys], effects, expectedDigest: pv.digest, confirm: true, idempotencyKey: key });
      setResults((r as unknown as { items: CoordinatedOutcome[] }).items);
      // a prévia também muda com a adoção: um resumo reaberto nunca reaproveita o cache anterior como confirmável
      await Promise.all([
        utils.institutionalTemplates.derivation.adoptionPlan.invalidate(),
        utils.institutionalTemplates.derivation.adoptionPreview.invalidate(),
        utils.institutionalTemplates.catalog.list.invalidate(),
      ]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível concluir.";
      if (/STALE_SELECTION/.test(msg)) { toast.error("A situação dos modelos mudou. Confira o resumo atualizado."); setKey(makeIdempotencyKey()); await preview.refetch(); }
      else toast.error(msg);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl" aria-label="Resumo da adoção de modelos">
        <DialogHeader>
          <DialogTitle>{results ? "Resultado" : "Resumo antes de confirmar"}</DialogTitle>
          <DialogDescription>Cada modelo vira um modelo do seu órgão, com a versão fixada. Nenhum modelo existente é substituído.</DialogDescription>
        </DialogHeader>
        {results ? (
          <ul className="space-y-1 text-sm" aria-label="Resultado por modelo">
            {results.map((r) => <li key={r.modelKey}><span className="font-medium">{pv?.items.find((i) => i.modelKey === r.modelKey)?.displayName ?? r.modelKey}</span>: {coordinatedOutcomeLabel(r)}</li>)}
          </ul>
        ) : (
          <div className="space-y-3 text-sm">
            <fieldset className="space-y-1">
              <label className="flex items-center gap-2"><input type="checkbox" checked={effects.makeAvailable} disabled={!allowed.makeAvailable} onChange={(e) => { setWanted((w) => ({ ...w, makeAvailable: e.target.checked })); setKey(makeIdempotencyKey()); }} />Disponibilizar para elaboração</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={effects.bind} disabled={!allowed.bind || !effects.makeAvailable} onChange={(e) => { setWanted((w) => ({ ...w, bind: e.target.checked })); setKey(makeIdempotencyKey()); }} />Usar automaticamente nos processos</label>
              {!allowed.makeAvailable && <p className="text-xs text-muted-foreground">Seu papel permite preparar rascunhos; a disponibilização fica com a gestão.</p>}
            </fieldset>
            {preview.isLoading ? <p>Montando o resumo…</p> : refreshing ? <p>Atualizando o resumo…</p> : preview.error ? <p className="text-destructive">{preview.error.message}</p> : pv?.items.map((i) => (
              <div key={i.modelKey} className="rounded border p-2">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{i.displayName}</span><Badge variant="outline">v{i.version}</Badge><Badge variant="secondary">{PREVIEW_STATE_LABEL[i.state] ?? i.state}</Badge></div>
                {i.plannedEffects.length > 0
                  ? <p className="text-xs">Vai: {i.plannedEffects.map((e) => effectLabel(e, i)).join("; ")}.</p>
                  : <p className="text-xs text-muted-foreground">Nada a fazer.</p>}
                {i.blockers.map((b) => <p key={b.code} className="text-xs text-amber-700 dark:text-amber-400">{b.message}</p>)}
              </div>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{results ? "Fechar" : "Cancelar"}</Button>
          {!results && <Button disabled={!confirmable} onClick={() => { void submit(); }}>{refreshing ? "Atualizando o resumo…" : confirmLabel(pv?.items ?? [])}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
