/**
 * DOC-UX-01 — Leitura documental de UMA revisão exata de Modelo Institucional (conceito A).
 *
 * Mostra o conteúdo REGISTRADO da revisão (texto fixo literal), com campos variáveis como marcadores legíveis, condições e
 * alternativas explicadas (nenhuma é escolhida), pendências informativas e trechos a elaborar no processo. Não é prévia de
 * composição (aba "Prévia e explicação"), nem minuta elaborada, nem documento oficial. Sem IA, sem escrita.
 * Genérico para qualquer tipo documental: a projeção vem de `institutionalTemplates.revisions.reading` (backend).
 */
import type { ReactNode } from "react";
import { BookOpenText, Loader2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { RevisionStatusBadge } from "@/components/institutionalTemplates/RevisionStatusBadge";
import { readingAnchorId, readingFieldPlaceholder, READING_NOTICE, type ReadingBlockView, type ReadingInlineView, type RevisionReadingResult } from "@/lib/institutionalTemplatesReading";

function Inline({ xs }: { xs: readonly ReadingInlineView[] }) {
  return (
    <>
      {xs.map((x, i) => {
        switch (x.k) {
          case "text": {
            let node: ReactNode = x.v;
            if (x.em) node = <em>{node}</em>;
            if (x.strong) node = <strong>{node}</strong>;
            return <span key={i}>{node}</span>;
          }
          case "field":
            return <span key={i} title={`Campo variável: ${x.name}`} data-field={x.name}
              className="rounded bg-primary/10 px-1 font-medium text-primary">{readingFieldPlaceholder(x.label)}</span>;
          case "xref":
            return <a key={i} href={`#${readingAnchorId(x.target)}`} className="underline decoration-dotted underline-offset-2" title="Remissão interna (o número final é atribuído na composição)">{x.label}</a>;
          case "when":
            return <span key={i} title={`Trecho condicionado: aplica-se quando ${x.condition}`}
              className="rounded border border-dashed border-amber-500/70 bg-amber-50 px-1 dark:bg-amber-950/40">
              <Inline xs={x.children} /><sup className="ml-0.5 text-[10px] text-amber-700 dark:text-amber-300">condicionado</sup></span>;
          case "aiSlot":
            return <span key={i} className="rounded border border-dashed border-violet-500/70 px-1 text-violet-700 dark:text-violet-300" title={`Slot ${x.slotKey}`}>[conteúdo a elaborar no processo]</span>;
        }
      })}
    </>
  );
}

function Frame({ tone, label, children }: { tone: "amber" | "sky" | "violet"; label: ReactNode; children?: ReactNode }) {
  const cls = {
    amber: "border-amber-500/70 bg-amber-50/60 dark:bg-amber-950/30",
    sky: "border-sky-500/70 bg-sky-50/60 dark:bg-sky-950/30",
    violet: "border-violet-500/70 bg-violet-50/60 dark:bg-violet-950/30",
  }[tone];
  return (
    <div className={`my-2 space-y-2 rounded-r-md border-l-4 py-2 pl-3 pr-2 ${cls}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function Blocks({ blocks }: { blocks: readonly ReadingBlockView[] }) {
  return <>{blocks.map((b, i) => <Block key={i} b={b} />)}</>;
}

function Block({ b }: { b: ReadingBlockView }) {
  switch (b.k) {
    case "heading": {
      const size = b.level <= 1 ? "text-lg" : b.level === 2 ? "text-base" : "text-sm";
      return <p role="heading" aria-level={Math.min(6, b.level + 2)} className={`mt-4 font-semibold ${size}`}><Inline xs={b.text} /></p>;
    }
    case "paragraph":
      return <p id={b.anchor ? readingAnchorId(b.anchor) : undefined} className="my-1.5 text-justify"><Inline xs={b.text} /></p>;
    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return <Tag className={`my-1.5 space-y-1 pl-6 ${b.ordered ? "list-decimal" : "list-disc"}`}>{b.items.map((it, i) => <li key={i}><Blocks blocks={it} /></li>)}</Tag>;
    }
    case "table":
      return (
        <div className="my-2 overflow-x-auto"><table className="w-full border-collapse text-xs">
          <thead><tr>{b.header.map((h, i) => <th key={i} className="border bg-muted/50 p-1.5 text-left"><Inline xs={h} /></th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border p-1.5 align-top"><Inline xs={c} /></td>)}</tr>)}</tbody>
        </table></div>
      );
    case "dataTable":
      return (
        <div className="my-2 overflow-x-auto"><table className="w-full border-collapse text-xs">
          <thead><tr>{b.columns.map((c, i) => <th key={i} className="border bg-muted/50 p-1.5 text-left" title={c.condition ? `Coluna exibida quando ${c.condition}` : undefined}><Inline xs={c.header} />{c.condition && <sup className="ml-0.5 text-amber-700 dark:text-amber-300">*</sup>}</th>)}</tr></thead>
          <tbody><tr><td colSpan={Math.max(1, b.columns.length)} className="border p-1.5 italic text-muted-foreground">Linhas preenchidas na elaboração com {readingFieldPlaceholder(b.sourceLabel)}{b.columns.some((c) => c.condition) ? " · * coluna condicionada" : ""}</td></tr></tbody>
        </table></div>
      );
    case "section":
      return (
        <section id={readingAnchorId(b.key)} className="mt-5 scroll-mt-20">
          {b.title && <h4 className="border-b pb-1 text-sm font-semibold uppercase tracking-wide"><Inline xs={b.title} /></h4>}
          {b.legalRef && <p className="text-xs text-muted-foreground">Fundamento: {b.legalRef}</p>}
          <Blocks blocks={b.children} />
        </section>
      );
    case "conditional":
      return (
        <>
          <Frame tone="amber" label={<>Aplica-se quando {b.condition}</>}><Blocks blocks={b.then} /></Frame>
          {b.otherwise && <Frame tone="amber" label={<>Caso contrário (quando não se aplicar a condição acima)</>}><Blocks blocks={b.otherwise} /></Frame>}
        </>
      );
    case "choice":
      return (
        <Frame tone="sky" label={<>Alternativas de cláusula — {b.rule.toLowerCase()}; a escolha decorre dos dados e decisões do processo (nenhuma está selecionada aqui)</>}>
          {b.branches.map((br, i) => (
            <div key={br.key} className="rounded-md border bg-background/60 p-2">
              <p className="text-xs font-medium">Alternativa {i + 1} — aplica-se quando {br.condition}</p>
              <Blocks blocks={br.children} />
            </div>
          ))}
        </Frame>
      );
    case "docRef":
      return <p className="my-1.5 italic text-muted-foreground">[Referência ao documento oficial {b.kind}{b.label ? <> — <Inline xs={b.label} /></> : null}, fixado em versão exata no processo]</p>;
    case "annex":
      return (
        <section id={readingAnchorId(b.id)} className="mt-8 scroll-mt-20 border-t-2 pt-3">
          <h4 className="text-sm font-semibold uppercase"><Inline xs={b.title} /></h4>
          <Blocks blocks={b.children} />
        </section>
      );
    case "aiSlot":
      return <Frame tone="violet" label={<>Conteúdo a elaborar no processo, com apoio de IA e sempre revisado por pessoa (trecho “{b.slotKey}”)</>} />;
    case "decision":
      return <p className="my-1 text-xs text-muted-foreground">Decisão que orienta este documento: {readingFieldPlaceholder(b.label)} (não aparece no texto)</p>;
    case "unknown":
      return <p role="alert" className="text-xs text-destructive">Elemento não reconhecido pela leitura: {b.t}. Consulte a aba Estrutura e edição.</p>;
  }
}

export function RevisionReadingContent({ data }: { data: RevisionReadingResult }) {
  const { revision: r, view } = data;
  return (
    <article aria-label={`Leitura da revisão ${r.revision}`} className="space-y-4">
      <div className="space-y-2 rounded-md border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100" data-testid="reading-notice">
        <p className="font-medium">{READING_NOTICE}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold">Revisão {r.revision}</span><RevisionStatusBadge status={r.status as never} />
          <span>id <span className="font-mono">{r.id}</span></span>
          <span>hash <span className="font-mono">{r.semanticHash.slice(0, 12)}…</span></span>
          <span>catálogo <span className="font-mono">{r.catalogVersion}</span></span>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        {([["Capítulos/seções", view.counts.sections], ["Anexos", view.counts.annexes], ["Trechos condicionados", view.counts.conditionals], ["Grupos de alternativas", view.counts.choices],
          ["Campos variáveis", view.counts.fields], ["Decisões do processo", view.counts.decisions], ["Trechos a elaborar (IA)", view.counts.aiSlots], ["Pendências informativas", view.counts.pendingInformative]] as const)
          .map(([label, n]) => <div key={label} className="rounded-md border p-2"><dt className="text-muted-foreground">{label}</dt><dd className="text-base font-semibold">{n}</dd></div>)}
      </dl>
      {!view.catalogAvailable && <p role="alert" className="text-sm text-destructive">O catálogo desta revisão não está disponível nesta instalação: os campos aparecem pelo nome técnico.</p>}
      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant="outline"><span className="mr-1 rounded bg-primary/10 px-1 text-primary">[Campo]</span> dado do processo</Badge>
        <Badge variant="outline"><span className="mr-1 h-3 w-1 bg-amber-500" /> condicionado</Badge>
        <Badge variant="outline"><span className="mr-1 h-3 w-1 bg-sky-500" /> alternativas</Badge>
        <Badge variant="outline"><span className="mr-1 h-3 w-1 bg-violet-500" /> a elaborar no processo</Badge>
      </div>
      <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
        <nav aria-label="Sumário da revisão" className="text-xs lg:sticky lg:top-20 lg:max-h-[75vh] lg:overflow-y-auto">
          <p className="mb-1 font-medium">Sumário</p>
          <ol className="space-y-0.5">
            {view.toc.map((t, i) => (
              <li key={`${i}-${t.kind}-${t.anchor}`} style={{ paddingLeft: `${t.depth * 10}px` }}>
                <a href={`#${readingAnchorId(t.anchor)}`} className={`hover:underline ${t.kind === "annex" ? "font-medium" : ""}`}>{t.title}</a>
                {t.conditional && <span className="ml-1 text-amber-700 dark:text-amber-300" title="Dentro de trecho condicionado ou alternativa">*</span>}
              </li>
            ))}
          </ol>
        </nav>
        <div className="min-w-0 rounded-md border bg-card p-4 text-sm leading-relaxed shadow-sm sm:p-6" data-testid="reading-document">
          <Blocks blocks={view.blocks} />
        </div>
      </div>
      <details className="rounded-md border p-2 text-xs">
        <summary className="cursor-pointer font-medium">Campos e decisões usados pelo modelo ({view.fields.length})</summary>
        <div className="mt-2 overflow-x-auto"><table className="w-full border-collapse">
          <thead><tr className="text-left"><th className="border p-1">Campo</th><th className="border p-1">Origem</th><th className="border p-1">Obrigatoriedade</th><th className="border p-1">Sem o dado, o texto traz</th><th className="border p-1">Nome técnico</th></tr></thead>
          <tbody>{view.fields.map((f) => (
            <tr key={f.name}>
              <td className="border p-1">{f.label}{!f.renderable && <span className="ml-1 text-muted-foreground">(decisão)</span>}</td>
              <td className="border p-1">{f.origin ?? "—"}</td>
              <td className="border p-1">{f.required ? "obrigatório" : f.requiredWhen ? `obrigatório quando ${f.requiredWhen}` : "opcional"}</td>
              <td className="border p-1">{f.absentText ? <span className="font-mono">{f.absentText}</span> : f.required ? "—" : "marca de revisão"}</td>
              <td className="border p-1 font-mono">{f.name}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </details>
    </article>
  );
}

/** Leitura da revisão selecionada (somente leitura; mesma autorização de "ler" do backend). */
export function RevisionReadingView({ revisionId }: { revisionId: string }) {
  const q = trpc.institutionalTemplates.revisions.reading.useQuery({ revisionId }, { staleTime: 60_000 });
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando a leitura da revisão…</p>;
  if (q.error) return <p role="alert" className="text-sm text-destructive">Não foi possível carregar a leitura: {q.error.message}</p>;
  if (!q.data) return null;
  return <RevisionReadingContent data={q.data as unknown as RevisionReadingResult} />;
}

export const ReadingTabIcon = BookOpenText;
