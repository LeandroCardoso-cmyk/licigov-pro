import React from "react";
import { toast } from "sonner";
import { useLocation, useSearch } from "wouter";
import { MonitorPlay } from "lucide-react";
import { calendarReferenceHref } from "@shared/operationalCalendar";
import { trpc } from "../../lib/trpc";
import CalendarOverviewCard from "./CalendarOverviewCard";
import OperationalDashboard from "./OperationalDashboard";
import OperationalIndicators from "./OperationalIndicators";
import { enterTvMode } from "./tv/fullscreen";
import OperationalMonitoringPanel from "./OperationalMonitoringPanel";
import OperationalCalendar from "./OperationalCalendar";
import OperationalTimeline from "./OperationalTimeline";
import OperationalInbox from "./OperationalInbox";
import OperationalRecommendations from "./OperationalRecommendations";
import OperationRecordWizard from "./OperationRecordWizard";
import LegacyImportWizard from "./LegacyImportWizard";
import OperationalRecordList from "./OperationalRecordList";

/**
 * DepartmentOperationHome — REAL (tRPC via filhos).
 *
 * Centro de Operações do Departamento de Licitações — o último Business Domain
 * principal. Consolida, organiza, acompanha e recomenda; nunca cria licitações,
 * contratos ou pareceres. Substitui a planilha operacional por uma experiência
 * moderna, inteligente e integrada aos demais Business Domains.
 */

type Tab = "centro" | "painel" | "calendario" | "timeline" | "caixa" | "registros";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "centro", label: "Visão Geral" },
  { key: "painel", label: "Painel" },
  { key: "calendario", label: "Calendário" },
  { key: "caixa", label: "Minha Caixa" },
  { key: "timeline", label: "Timeline" },
  { key: "registros", label: "Registros" },
];

/** `/centro-operacoes?aba=calendario` abre direto na aba (retorno do Modo TV). Valor desconhecido ⇒ Visão Geral. */
function tabFromQuery(search: string): Tab {
  const wanted = new URLSearchParams(search).get("aba");
  return TABS.find((t) => t.key === wanted)?.key ?? "centro";
}

interface DepartmentOperationHomeProps {
  /**
   * Renderiza o cabeçalho interno (título + subtítulo + botão de relatório).
   * Quando o componente é embutido numa página que já provê o cabeçalho
   * institucional (ex.: Centro de Operações), passar `false` evita título
   * duplicado. Default `true` — preserva o comportamento standalone.
   */
  showPageHeader?: boolean;
}

export default function DepartmentOperationHome({ showPageHeader = true }: DepartmentOperationHomeProps) {
  const search = useSearch();
  const [tab, setTab] = React.useState<Tab>(() => tabFromQuery(search));
  const [calendarDate, setCalendarDate] = React.useState<string | undefined>();
  const [focusRecordId, setFocusRecordId] = React.useState<string | null>(null);
  const openRecord = (id: string) => { setFocusRecordId(id); setTab("registros"); };
  const [, navigate] = useLocation();
  const openReference = (type: string, id: string) => {
    if (type === "operation_record") { openRecord(id); return; }
    const href = calendarReferenceHref(type, id);
    if (href) { navigate(href); return; }
    // Vencimentos: o módulo de Contratos ainda não tem endereço por contrato; abre a lista.
    if (type === "contrato" || type === "aditivo" || type === "ata") navigate("/contratos");
  };
  const openCalendar = (date?: string) => { setCalendarDate(date); setTab("calendario"); };
  const openTv = () => enterTvMode(() => navigate("/centro-operacoes/tv"));
  // PR B (Escopo 4) — o botão agora ENTREGA o relatório: antes a mutation era
  // disparada e o resultado descartado (botão sem comportamento visível). O
  // Document Engine ainda produz o relatório em MARKDOWN; para não prometer o que
  // não entrega, o botão e o arquivo refletem o formato real (.md). A renderização
  // binária em DOCX/PDF permanece follow-up documentado (PR_B_CANONICAL_CUTOVER.md).
  const generateReport = trpc.departmentOperation.generateReport.useMutation({
    onSuccess: (report) => {
      try {
        const blob = new Blob([report.content], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        // Nome e extensão compatíveis com o conteúdo real (Markdown).
        const safeBase = report.title.replace(/[^a-zA-Z0-9_\-. ]/g, "_").trim() || "relatorio-operacional";
        a.download = `${safeBase}.md`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast.success("Relatório operacional baixado (Markdown).");
      } catch {
        toast.error("Não foi possível baixar o relatório.");
      }
    },
    onError: (e) => toast.error("Erro ao gerar o relatório: " + e.message),
  });

  const tvButton = (
    <button type="button" onClick={openTv} className="inline-flex items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted">
      <MonitorPlay aria-hidden="true" className="h-4 w-4" />Modo TV
    </button>
  );
  const reportButton = (
    <button type="button" onClick={() => generateReport.mutate({ kind: "operacional" })} disabled={generateReport.isPending}
      className="rounded-md border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
      {generateReport.isPending ? "Gerando…" : "Baixar relatório operacional"}
    </button>
  );

  return (
    <div className="space-y-5">
      {showPageHeader ? (
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-foreground">Centro de Operações</h1>
            <p className="text-xs text-muted-foreground">Como está o departamento agora? O que precisa da minha atenção?</p>
          </div>
          <div className="flex items-center gap-2">{tvButton}{reportButton}</div>
        </header>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Áreas do Centro de Operações" className="flex flex-wrap gap-1 rounded-lg bg-muted p-0.5 text-xs font-medium">
        {TABS.map((t) => (
          <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => setTab(t.key)} className={`rounded-md px-3 py-1 transition ${tab === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>{t.label}</button>
        ))}
      </div>
      {!showPageHeader && <div className="flex flex-wrap items-center gap-2">{tvButton}{reportButton}</div>}
      </div>

      {tab === "centro" && (
        <div className="space-y-6">
          <OperationalIndicators compact />
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2"><OperationalDashboard onOpenReference={openReference} /></div>
            <div className="space-y-6"><CalendarOverviewCard onOpenCalendar={openCalendar} /><OperationalRecommendations /></div>
          </div>
          <OperationalMonitoringPanel onOpen={(id, origin) => { if (origin !== "processo_licitatorio" && origin !== "contratacao_direta") openRecord(id); }} />
        </div>
      )}
      {tab === "painel" && <OperationalMonitoringPanel onOpen={(id, origin) => { if (origin !== "processo_licitatorio" && origin !== "contratacao_direta") openRecord(id); }} />}
      {tab === "calendario" && <OperationalCalendar key={calendarDate ?? "mes"} initialDate={calendarDate} onOpenReference={openReference} />}
      {tab === "caixa" && <OperationalInbox />}
      {tab === "timeline" && <OperationalTimeline />}
      {tab === "registros" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <OperationRecordWizard />
          <LegacyImportWizard />
          <OperationalRecordList focusRecordId={focusRecordId} />
        </div>
      )}
    </div>
  );
}
