import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { judgmentApi, useJudgmentUtils } from "@/components/judgment/api";
import { PAGE_STATE } from "@/components/judgment/view";

export interface Target { readonly documentId: string; readonly fileName: string; readonly page: number }
export const reasonOf = (e: unknown, fallback = "Não foi possível concluir. Tente novamente."): string => domainErrorMessage(e instanceof Error ? e.message : null, fallback);

/** Executa uma ação e recarrega a Central, inclusive quando falha: num conflito, a tela passa a mostrar o que está gravado. */
export function useAct() {
  const utils = useJudgmentUtils(), [busy, setBusy] = useState<string | null>(null);
  const act = async <T,>(name: string, run: () => Promise<T>, done?: string | ((r: T) => string)): Promise<T | undefined> => {
    setBusy(name);
    try { const r = await run(); if (done) toast.success(typeof done === "string" ? done : done(r)); return r; }
    catch (e) { toast.error(reasonOf(e)); return undefined; }
    finally { await Promise.all([utils.state.invalidate(), utils.bidder.invalidate(), utils.find.invalidate(), utils.settingsSuggestions.invalidate(), utils.sheetFacts.invalidate(), utils.sequence.invalidate()]); setBusy(null); }
  };
  return { act, busy };
}

export function Field({ label, id, hint, className, children }: { label: string; id: string; hint?: string; className?: string; children?: React.ReactNode }) {
  return <div className={`space-y-1 ${className ?? ""}`}><Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}
export function TextField({ label, id, hint, value, onChange, className, ...rest }: { label: string; id: string; hint?: string; value: string; onChange: (v: string) => void } & Omit<React.ComponentProps<typeof Input>, "onChange" | "value" | "id">) {
  return <Field label={label} id={id} hint={hint} className={className}><Input id={id} value={value} onChange={(e) => onChange(e.target.value)} {...rest} /></Field>;
}
interface FactView<T> { readonly sure: boolean; readonly options: readonly { readonly value: T; readonly doubt: string; readonly source: { readonly documentId: string; readonly fileName: string; readonly page: number; readonly excerpt: string } }[] }
/** De onde veio o valor do campo e, quando o arquivo traz outro, o que ele diz. Nunca troca o que a pessoa escreveu ou gravou. */
export function FactHint<T>({ fact, current, show, onUse, onOpen, disabled }: { fact: FactView<T> | undefined; current: T | null | undefined; show: (v: T) => string; onUse: (v: T) => void; onOpen: (t: Target) => void; disabled?: boolean }) {
  if (!fact) return null;
  const now = current === null || current === undefined ? null : show(current);
  return <ul className="space-y-1 text-xs text-muted-foreground">{fact.options.map((o, i) => {
    const used = now !== null && show(o.value) === now, place = <button type="button" title={o.source.excerpt} className="break-words text-left font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen(o.source)}>{o.source.fileName}, página {o.source.page}</button>;
    return <li key={i}>{used ? <>Lido em {place}.</> : <>{now !== null || fact.options.length > 1 ? "Também consta " : "Encontrado "}{show(o.value)} em {place}. <button type="button" disabled={disabled} className="font-medium text-primary underline underline-offset-4 disabled:opacity-60" onClick={() => onUse(o.value)}>Usar {show(o.value)}</button></>}{o.doubt && <span className="block text-amber-800 dark:text-amber-200">{o.doubt}</span>}</li>;
  })}</ul>;
}
export function Choice<T extends string>({ label, id, value, options, onChange, disabled }: { label: string; id: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; disabled?: boolean }) {
  return <Field label={label} id={id}><select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
}

/** Página citada como evidência: o texto lido fica ao lado do caminho para o original, que é o que vale. */
export function PageViewer({ workspaceId, target, onClose, onMove }: { workspaceId: string; target: Target | null; onClose: () => void; onMove: (t: Target) => void }) {
  const input = { workspaceId, documentId: target?.documentId ?? "", page: target?.page ?? 1 };
  const page = judgmentApi.page.useQuery(input, { enabled: !!target, retry: false });
  const original = judgmentApi.originalUrl.useQuery({ workspaceId, documentId: input.documentId }, { enabled: !!target, staleTime: 300_000, retry: false });
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        {target && <>
          <DialogHeader><DialogTitle className="break-words pr-6 text-base">{target.fileName}, página {target.page}</DialogTitle>
            <DialogDescription>{page.data ? `${PAGE_STATE[page.data.state]}${page.data.confidence !== null ? `, confiança de ${page.data.confidence}%` : ""}. ` : ""}O arquivo original é a referência; este texto serve para localizar.</DialogDescription></DialogHeader>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={target.page <= 1} onClick={() => onMove({ ...target, page: target.page - 1 })}>Página anterior</Button>
            <Button size="sm" variant="outline" disabled={!page.data} onClick={() => onMove({ ...target, page: target.page + 1 })}>Próxima página</Button>
            {original.data && <Button size="sm" asChild><a href={`${original.data.url}${original.data.isPdf ? `#page=${target.page}` : ""}`} target="_blank" rel="noopener noreferrer">Abrir o original</a></Button>}
          </div>
          <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-4 font-sans text-sm">{page.isError ? reasonOf(page.error, "Esta página não existe no documento.") : page.isLoading ? "Carregando a página…" : page.data?.text || "Nenhum texto foi lido nesta página. Confira no arquivo original."}</pre>
        </>}
      </DialogContent>
    </Dialog>
  );
}
