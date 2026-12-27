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
    finally { await Promise.all([utils.state.invalidate(), utils.bidder.invalidate(), utils.find.invalidate()]); setBusy(null); }
  };
  return { act, busy };
}

export function Field({ label, id, hint, className, children }: { label: string; id: string; hint?: string; className?: string; children?: React.ReactNode }) {
  return <div className={`space-y-1 ${className ?? ""}`}><Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}
export function TextField({ label, id, hint, value, onChange, className, ...rest }: { label: string; id: string; hint?: string; value: string; onChange: (v: string) => void } & Omit<React.ComponentProps<typeof Input>, "onChange" | "value" | "id">) {
  return <Field label={label} id={id} hint={hint} className={className}><Input id={id} value={value} onChange={(e) => onChange(e.target.value)} {...rest} /></Field>;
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
