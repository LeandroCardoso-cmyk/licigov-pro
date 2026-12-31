/**
 * Central de Julgamento Inteligente — apoio a quem conduz a habilitação e o julgamento. Mostra o que os documentos dizem, com a
 * página de cada evidência. Não habilita, não desclassifica e não publica: a decisão é da pessoa e da autoridade competente.
 */
import { useState } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineError } from "@/components/ui/InlineError";
import { PageShell } from "@/components/ui/PageHeader";
import { PageLoader } from "@/components/ui/PageLoader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EngineeringPanel } from "@/components/judgment/EngineeringPanel";
import { FindingsPanel } from "@/components/judgment/FindingsPanel";
import { MatrixPanel } from "@/components/judgment/MatrixPanel";
import { ProposalPanel } from "@/components/judgment/ProposalPanel";
import { SequenceNote } from "@/components/judgment/SequenceNote";
import { SessionPanel } from "@/components/judgment/SessionPanel";
import { SetupPanel } from "@/components/judgment/SetupPanel";
import { Choice, PageViewer, reasonOf, TextField, useAct, type Target } from "@/components/judgment/shared";
import { judgmentApi } from "@/components/judgment/api";
import { formatCnpj, orderOf, tabsFor } from "@/components/judgment/view";

/** `canWrite` só esconde ações de quem não pode usá-las; quem decide a permissão é o servidor. */
export default function CentralJulgamento() {
  const { id } = useParams<{ id?: string }>(), access = judgmentApi.availability.useQuery(undefined, { retry: false });
  if (access.isLoading) return <PageLoader />;
  if (access.isError) return <InlineError title="Central de Julgamento" message={reasonOf(access.error)} />;
  if (!access.data?.enabled) return <PageShell title="Central de Julgamento" icon={Scale} showBack><EmptyState icon={Scale} title="Central ainda não liberada para o seu órgão" description="Fale com quem administra o LiciGov Pro no seu órgão." /></PageShell>;
  return id ? <ProcessCentral processId={decodeURIComponent(id)} canWrite={access.data.canWrite} /> : <ProcessList />;
}

function ProcessList() {
  const q = judgmentApi.processes.useQuery(), [filter, setFilter] = useState(""), text = filter.trim().toLowerCase(), rows = (q.data ?? []).filter((p) => !text || `${p.number} ${p.object}`.toLowerCase().includes(text));
  return (
    <PageShell title="Central de Julgamento" description="Escolha o processo. Serve também para licitação que já estava em andamento." icon={Scale} showBack>
      {q.isError ? <InlineError message={reasonOf(q.error)} /> : !q.data ? <PageLoader /> : <div className="space-y-4">
        <TextField id="filter" label="Procurar por número ou objeto" className="max-w-md" value={filter} onChange={setFilter} />
        {!rows.length && <p className="text-sm text-muted-foreground">{text ? "Nenhum processo encontrado." : "Ainda não há processo neste órgão. Crie o processo em Processos e volte aqui."}</p>}
        <ul className="divide-y divide-border rounded-md border border-border empty:hidden">{rows.map((p) => <li key={p.processId}><Link href={`/central-julgamento/${encodeURIComponent(p.processId)}`} className="flex flex-wrap items-center gap-3 p-3 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="text-sm font-semibold">{p.number}</span><span className="min-w-0 flex-1 text-sm text-muted-foreground">{p.object}</span>{p.hasCentral && <StatusBadge label="Em andamento" tone="info" />}</Link></li>)}</ul></div>}
    </PageShell>
  );
}

function ProcessCentral({ processId, canWrite }: { processId: string; canWrite: boolean }) {
  const found = judgmentApi.find.useQuery({ processId }, { enabled: !!processId, retry: false });
  const open = judgmentApi.open.useMutation(), { act, busy } = useAct(), breadcrumbs = [{ label: "Central de Julgamento", href: "/central-julgamento" }, { label: "Processo" }];
  if (found.isLoading) return <PageLoader />;
  if (found.isError || !found.data) return <InlineError title="Central de Julgamento" message={reasonOf(found.error, "Não foi possível abrir este processo.")} />;
  const { process, workspaceId, hasOfficialNotice } = found.data;
  return (
    <PageShell title="Central de Julgamento" description={`Processo ${process.number}. ${process.object}`} breadcrumbs={breadcrumbs} icon={Scale} showBack>
      {workspaceId ? <Workspace workspaceId={workspaceId} processId={processId} hasOfficialNotice={hasOfficialNotice} canWrite={canWrite} />
        : <EmptyState icon={Scale} title="Central ainda não aberta para este processo" description="Vale também para licitação que já estava em andamento: basta o edital em vigor." action={canWrite && !busy ? { label: "Abrir a Central de Julgamento", onClick: () => void act("abrir", () => open.mutateAsync({ processId })) } : undefined} />}
    </PageShell>
  );
}

function Workspace({ workspaceId, processId, hasOfficialNotice, canWrite }: { workspaceId: string; processId: string; hasOfficialNotice: boolean; canWrite: boolean }) {
  const search = new URLSearchParams(useSearch()), [path, navigate] = useLocation(), [target, setTarget] = useState<Target | null>(null);
  const state = judgmentApi.state.useQuery({ workspaceId }), out = judgmentApi.exportJudgment.useMutation(), { act, busy } = useAct();
  const wanted = search.get("licitante"), key = state.data?.bidders.some((b) => b.key === wanted) ? wanted! : (state.data?.bidders[0]?.key ?? ""), requirement = search.get("requisito");
  // A ordem só muda as abas. A regularidade fiscal segue a mesma regra em qualquer ordem, mesmo sem resposta do servidor. Nenhuma etapa é travada.
  const sequence = judgmentApi.sequence.useQuery({ workspaceId }, { retry: false }), order = orderOf(search.get("ordem"), sequence.data?.order), tabs = tabsFor(order);
  const fiscal = sequence.data?.fiscal ?? (state.data?.matrix?.value.requirements ?? []).filter((r) => r.kind.startsWith("cnd_")).map((r) => r.key), fiscalNote = sequence.data?.fiscalNotes[key];
  const tab = tabs.some(([k]) => k === search.get("aba")) ? search.get("aba")! : requirement ? "habilitacao" : "preparacao";
  const bidder = judgmentApi.bidder.useQuery({ workspaceId, bidderKey: key }, { enabled: !!key });
  const go = (p: Record<string, string | null>) => { const q = new URLSearchParams(search); for (const [k, v] of Object.entries(p)) if (v) q.set(k, v); else q.delete(k); navigate(`${path}?${q}`, { replace: true }); };
  if (state.isError) return <InlineError message={reasonOf(state.error)} />;
  if (!state.data || sequence.isLoading) return <PageLoader />;
  const s = state.data, b = bidder.data?.bidderKey === key ? bidder.data : null, needsBidder = tab !== "preparacao" && tab !== "requisitos";
  const report = (format: "docx" | "pdf") => act("relatorio", () => out.mutateAsync({ workspaceId, bidderKey: key, what: "relatorio", format }), "Relatório gerado.").then((r) => { if (r) window.location.assign(r.url); });
  return (
    <Tabs value={tab} onValueChange={(v) => go({ aba: v, requisito: null })} className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <TabsList className="h-auto flex-wrap justify-start">{tabs.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList>
        {s.bidders.length > 0 && tab !== "requisitos" && <div className="ml-auto flex flex-wrap items-end gap-2"><div className="w-72 max-w-full"><Choice id="bidder" label="Licitante" value={key} onChange={(k) => go({ licitante: k, requisito: null })} options={s.bidders.map((x) => [x.key, `${x.value.name} (${formatCnpj(x.value.cnpj)})`] as const)} /></div>
          {canWrite && needsBidder && (["docx", "pdf"] as const).map((f) => <Button key={f} variant="outline" disabled={!!busy || !b || (!b.findings.length && !b.comparison && !b.engineering)} onClick={() => void report(f)}>Relatório em {f === "docx" ? "Word" : "PDF"}</Button>)}</div>}
      </div>
      <SequenceNote sequence={sequence.data} failed={sequence.isError && !sequence.data} order={order} onOrder={(o) => go({ ordem: o })} onOpen={setTarget} />
      <TabsContent value="preparacao"><SetupPanel state={s} processId={processId} hasOfficialNotice={hasOfficialNotice} canWrite={canWrite} bidder={s.bidders.find((x) => x.key === key) ?? null} onBidder={(k) => go({ licitante: k })} onOpen={setTarget} /></TabsContent>
      <TabsContent value="requisitos"><MatrixPanel key={s.matrix?.revision ?? 0} state={s} canWrite={canWrite} onOpen={setTarget} /></TabsContent>
      {needsBidder && !key && <EmptyState icon={Scale} title="Nenhum licitante incluído" description="Inclua o licitante e os documentos dele em Preparação." action={{ label: "Ir para Preparação", onClick: () => go({ aba: "preparacao" }) }} />}
      {needsBidder && key && (bidder.isError ? <InlineError message={reasonOf(bidder.error)} /> : !b ? <PageLoader /> : <>
        <TabsContent value="habilitacao"><FindingsPanel key={key} fiscal={fiscal} fiscalNote={fiscalNote} workspaceId={workspaceId} b={b} hasMatrix={!!s.matrix} canWrite={canWrite} requirement={requirement} onRequirement={(k) => go({ aba: "habilitacao", requisito: k })} onOpen={setTarget} /></TabsContent>
        <TabsContent value="proposta"><ProposalPanel key={key} onSheet={() => go({ aba: "planilha", requisito: null })} state={s} b={b} canWrite={canWrite} onOpen={setTarget} /></TabsContent>
        <TabsContent value="planilha"><EngineeringPanel key={key} onProposal={() => go({ aba: "proposta", requisito: null })} state={s} b={b} canWrite={canWrite} onOpen={setTarget} /></TabsContent>
        <TabsContent value="sessao"><SessionPanel key={key} fiscal={fiscal} fiscalNote={fiscalNote} state={s} b={b} canWrite={canWrite} onBidder={(k) => go({ licitante: k })} onOpen={setTarget} /></TabsContent></>)}
      <PageViewer workspaceId={workspaceId} target={target} onClose={() => setTarget(null)} onMove={setTarget} />
    </Tabs>
  );
}
