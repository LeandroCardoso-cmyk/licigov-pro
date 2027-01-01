import { useState } from "react";
import { Link } from "wouter";
import { Streamdown } from "streamdown";
import { ArrowRight, Check, Copy, RotateCcw } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { Button } from "@/components/ui/button";

export type Turn = inferRouterOutputs<AppRouter>["assistant"]["send"]["turn"];

const SEAL = {
  fundamentada: { label: "Com base oficial", className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  parcial: { label: "Base parcial", className: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200" },
  insuficiente: { label: "Sem base oficial suficiente", className: "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300" },
} as const;
const SPHERE: Record<string, string> = { federal: "Federal", estadual: "Estadual", municipal: "Municipal" };
const summaryClass = "cursor-pointer rounded text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/** Mensagem da pessoa. */
export function QuestionBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary/10 px-4 py-2.5 text-base text-foreground">{text}</p>
    </div>
  );
}

/** Resposta: texto primeiro; fontes, material consultado e limites ficam a um clique. */
export function AssistantTurn({ turn, onRetry }: { turn: Turn; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false);
  if (turn.state === "processing") return <Thinking />;
  if (turn.state === "failed") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-base text-foreground">
        <p>{turn.answer}</p>
        {onRetry && <Button size="sm" variant="outline" onClick={onRetry}><RotateCcw /> Tentar de novo</Button>}
      </div>
    );
  }
  const seal = turn.evidenceSufficiency ? SEAL[turn.evidenceSufficiency] : null;
  const openLimits = turn.limitations.slice(0, 2);
  const notes = [...turn.limitations.slice(2), ...turn.observations];
  const copy = async () => {
    try { await navigator.clipboard.writeText(turn.answer); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sem permissão da área de transferência */ }
  };

  return (
    <article className="space-y-3">
      <div className="prose prose-sm max-w-none break-words text-base leading-relaxed text-foreground prose-headings:text-foreground prose-strong:text-foreground prose-a:text-primary">
        <Streamdown>{turn.answer}</Streamdown>
      </div>

      {turn.handoff && (turn.handoff.href
        ? <Link href={turn.handoff.href} className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted">Abrir {turn.handoff.label} <ArrowRight className="size-4" aria-hidden /></Link>
        : <Button size="sm" variant="outline" disabled>{turn.handoff.label} ainda não disponível</Button>)}

      {openLimits.length > 0 && <div className="space-y-1 border-l-2 border-amber-400 pl-3 text-sm text-foreground dark:border-amber-600">{openLimits.map((l) => <p key={l}>{l}</p>)}</div>}

      <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
        {seal && <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${seal.className}`}>{seal.label}</span>}
        {turn.sources.length > 0 && (
          <details className="open:basis-full">
            <summary className={summaryClass}>Fontes ({turn.sources.length})</summary>
            <ol className="mt-2 space-y-3">
              {turn.sources.map((s, i) => (
                <li key={`${s.citation}-${i}`} className="text-sm text-foreground">
                  <p className="font-medium">{s.citation || s.title}</p>
                  <p className="text-xs text-muted-foreground">{[s.nature, s.authority, SPHERE[s.jurisdiction] ?? s.jurisdiction, s.version && (/^ficha/.test(s.version) ? s.version : `versão ${s.version}`)].filter(Boolean).join(" · ")}</p>
                  {(s.note || s.url) && (
                    <p className="text-xs text-muted-foreground">
                      {s.note}{" "}
                      {/^https:\/\//.test(s.url) && <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">Abrir fonte oficial</a>}
                    </p>
                  )}
                  <blockquote className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 border-border pl-3 text-muted-foreground">{s.passage}</blockquote>
                </li>
              ))}
            </ol>
          </details>
        )}
        {turn.references.length > 0 && (
          <details className="open:basis-full">
            <summary className={summaryClass}>Material consultado ({turn.references.length})</summary>
            <ul className="mt-2 space-y-3">
              {turn.references.map((r) => (
                <li key={r.id} className="text-sm text-foreground">
                  <p className="break-words font-medium">{r.label}</p>
                  <p className="text-xs text-muted-foreground">{r.coverage}</p>
                  {r.excerpts.map((e, i) => (
                    <blockquote key={i} className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 border-border pl-3 text-muted-foreground"><span className="font-medium text-foreground">{e.locator}: </span>{e.text}</blockquote>
                  ))}
                </li>
              ))}
            </ul>
          </details>
        )}
        {notes.length > 0 && (
          <details className="open:basis-full">
            <summary className={summaryClass}>Limites desta resposta</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        )}
        <button type="button" onClick={copy} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}{copied ? "Copiado" : "Copiar"}
        </button>
      </div>
    </article>
  );
}

export function Thinking() {
  return <p role="status" className="animate-pulse text-base text-muted-foreground motion-reduce:animate-none">Consultando as fontes…</p>;
}
