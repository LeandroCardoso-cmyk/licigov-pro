import React from "react";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { ArrowLeft, Inbox } from "lucide-react";
import { trpc } from "../../lib/trpc";
import InstitutionalInbox from "./InstitutionalInbox";
import LawyerDashboard from "./LawyerDashboard";
import MyOpinionRequests from "./MyOpinionRequests";
import { useAuth } from "@/_core/hooks/useAuth";
import StandaloneOpinionRequest from "./StandaloneOpinionRequest";
import RequestContextPanel from "./RequestContextPanel";
import LegalOpinionEditor from "./LegalOpinionEditor";
import LegalOpinionViewer from "./LegalOpinionViewer";
import SignaturePanel from "./SignaturePanel";
import TimelinePanel from "./TimelinePanel";
import OpinionHistory from "./OpinionHistory";
import OfficialDocumentPanel from "../documents/OfficialDocumentPanel";
import { stageLabel, STAGE_CLASSES } from "./labels";
import { REASONING_QUERY_OPTIONS, reasoningQueryEnabled, reasoningViewState } from "./legalOpinionQueryOrchestration";
import { Section } from "@/components/ui/Section";

/**
 * LegalOpinionHome — REAL (tRPC).
 *
 * Página raiz do Business Domain Parecer Jurídico. O Procurador trabalha
 * EXCLUSIVAMENTE aqui: escolhe uma solicitação na Caixa Institucional, o sistema
 * carrega automaticamente todo o contexto, e ele elabora → assina → devolve. A
 * resposta retorna sozinha à origem via Institutional Request Engine.
 */

type Tab = "inbox" | "dashboard";

export default function LegalOpinionHome() {
  const [tab, setTab] = React.useState<Tab>("inbox");
  const [workspaceId, setWorkspaceId] = React.useState<string>("");

  const enabled = workspaceId.trim().length > 0;
  // Conteúdo OPERACIONAL (documentos, timeline, rascunho) — leitura de banco, abre rápido.
  const { data: ctx, isLoading } = trpc.legalOpinionWorkspace.loadContext.useQuery(
    { workspaceId },
    { enabled },
  );
  // Reasoning & Explainability (APOIO) — Copiloto Jurídico (Kernel → RAG/LLM). Consulta
  // SEPARADA e acionada só pelo botão "Solicitar apoio da IA" (abrir o trabalho não executa IA; trocar de trabalho exige novo pedido). Só habilita APÓS o SUCCESS de loadContext: com o
  // `httpBatchLink` global, habilitar junto agruparia as duas na MESMA requisição HTTP e a
  // resposta operacional ficaria refém do LLM. Adiar a habilitação força uma 2ª requisição,
  // fora do batch inicial — sem tocar no transporte global.
  // PROMPT 11.2 (RBAC) — o Reasoning aciona a IA (piso operator no servidor): só é solicitado por quem pode acioná-lo.
  const { hasRole, isLoading: roleLoading } = useOrgRole();
  const canReason = !roleLoading && hasRole("operator");
  const [reasoningRequestedFor, setReasoningRequestedFor] = React.useState<string | null>(null);
  // Trocar de trabalho — inclusive sair e voltar ao mesmo — descarta o pedido anterior: a IA só executa por novo clique.
  const openWorkspace = (id: string) => { setReasoningRequestedFor(null); setWorkspaceId(id); };
  const reasoningEnabled = canReason && reasoningQueryEnabled({ workspaceSelected: enabled, contextLoaded: Boolean(ctx), requested: enabled && reasoningRequestedFor === workspaceId });
  const {
    data: reasoning, isFetching: reasoningFetching, isError: reasoningIsError, refetch: refetchReasoning,
  } = trpc.legalOpinionWorkspace.loadReasoning.useQuery(
    { workspaceId },
    { ...REASONING_QUERY_OPTIONS, enabled: reasoningEnabled },
  );
  const reasoningState = reasoningViewState({
    enabled: reasoningEnabled, isFetching: reasoningFetching, isError: reasoningIsError, hasData: Boolean(reasoning),
  });

  const stage = ctx?.workspace?.currentStage ?? "INBOX";
  const hasDraft = Boolean(ctx?.draft);
  const signed = Boolean(ctx?.draft?.signed);
  // Elaborar, salvar, assinar e devolver são do procurador designado (o servidor recusa os demais): quem só acompanha vê o texto, sem formulário.
  const { user } = useAuth();
  const isAssignee = Boolean(user && ctx?.workspace?.assignedLawyer === user.id);
  const [unsavedChanges, setUnsavedChanges] = React.useState(false);

  return (
    <div className="space-y-6">
      {/* Micro-Polish: sem título duplicado — a identidade "Parecer Jurídico" já vem do
          PageHeader canônico. Aqui fica apenas o contexto operacional (alternador Caixa/Painel). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">Alterne entre a Caixa Institucional e o Painel do Procurador.</p>
        <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium">
          <button type="button" onClick={() => setTab("inbox")}
            className={`rounded-md px-3 py-1 transition ${tab === "inbox" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Caixa</button>
          <button type="button" onClick={() => setTab("dashboard")}
            className={`rounded-md px-3 py-1 transition ${tab === "dashboard" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Painel</button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Coluna esquerda: caixa / painel */}
        <div className="space-y-4 lg:col-span-2">
          {tab === "inbox"
            ? <InstitutionalInbox onOpenWorkspace={openWorkspace} />
            : <LawyerDashboard onOpenWorkspace={openWorkspace} />}
          <MyOpinionRequests onOpenWorkspace={openWorkspace} />
          <StandaloneOpinionRequest />
        </div>

        {/* Coluna direita: trabalho sobre o parecer selecionado */}
        <div className="space-y-5 lg:col-span-3">
          {!enabled ? (
            /* Micro-Polish: empty state mais integrado (recua com bg-muted/30 + borda
               tracejada suave, alinhamento vertical e altura moderada) — deixa de ser um
               bloco oco dominante que competia com a Caixa à esquerda, sem virar card pesado. */
            <div className="flex min-h-[13rem] flex-col items-center justify-center rounded-xl border border-dashed border-border/60 bg-muted/30 px-6 py-8 text-center">
              <span className="mb-3 inline-flex rounded-full bg-muted p-2.5 text-muted-foreground">
                <Inbox className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-foreground">Selecione uma solicitação</p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                Escolha um item na Caixa Institucional ao lado para carregar o contexto e começar a elaborar o parecer.
              </p>
            </div>
          ) : isLoading ? (
            <div className="space-y-3">
              <div className="h-24 animate-pulse rounded-lg bg-muted" />
              <div className="h-40 animate-pulse rounded-lg bg-muted" />
            </div>
          ) : (
            <>
              {/* V1 UI/UX Stabilization — afordância explícita de retorno à Caixa: antes só
                  se saía do trabalho ao concluir a assinatura (onReturned). Limpa o
                  workspace selecionado sem mutação e sem reload. */}
              <button
                type="button"
                onClick={() => openWorkspace("")}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Voltar à caixa
              </button>

              <div className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-foreground">Trabalho {workspaceId.slice(0, 8)}…</p>
                  <p className="text-xs text-muted-foreground">Origem: {ctx?.reference?.label ?? "não identificada"}</p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STAGE_CLASSES[stage] ?? STAGE_CLASSES.INBOX}`}>
                  {stageLabel(stage)}
                </span>
              </div>

              {/* Agrupamento institucional de NÍVEL 1 (V1 Visual Refinement, passagem 2):
                  contexto/apoio → elaboração → documentos oficiais → rastreabilidade.
                  Mesmos componentes/props; só hierarquia de seções. */}
              <Section title="Contexto e apoio à decisão" description="Documentos referenciados e camada cognitiva supervisionada.">
                <RequestContextPanel
                  documents={ctx?.documents ?? []}
                  reasoning={reasoning?.reasoning}
                  explainability={reasoning?.explainability}
                  risks={reasoning?.risks ?? []}
                  recommendations={reasoning?.recommendations ?? []}
                  snapshots={ctx?.snapshots ?? []}
                  analysis={reasoning?.analysis ?? null}
                  reasoningState={reasoningState}
                  onRequestReasoning={canReason ? () => setReasoningRequestedFor(workspaceId) : undefined}
                  onRetryReasoning={() => { void refetchReasoning(); }}
                />
              </Section>

              <Section title="Elaboração e assinatura" description="Redija o parecer, revise a versão e assine.">
                <div className="space-y-5">
                  {!isAssignee && <p className="rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="opinion-read-only">Somente leitura: a elaboração e a assinatura são do procurador designado para este trabalho.</p>}
                  {isAssignee && signed && <p className="rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="opinion-signed-frozen">Parecer assinado: o texto não recebe novas edições. Uma nova análise exige nova solicitação.</p>}
                  {isAssignee && !signed && <LegalOpinionEditor onDirtyChange={setUnsavedChanges} workspaceId={workspaceId} hasDraft={hasDraft} draft={ctx?.draft ?? null} loading={isLoading} reportStarter={ctx?.reportStarter ?? null} />}
                  {hasDraft && <LegalOpinionViewer draft={ctx?.draft ?? null} />}
                  {isAssignee && <SignaturePanel workspaceId={workspaceId} signed={signed} version={ctx?.draft?.version} unsavedChanges={!signed && unsavedChanges} onReturned={() => openWorkspace("")} />}
                </div>
              </Section>

              {/* V1 — superfície de Documentos Oficiais do Parecer. A exportação institucional
                  (DOCX/PDF) só é oferecida para a versão ASSINADA/emitido (policy server-owned:
                  parecer_juridico → "emitido"); rascunhos aparecem como histórico/preview mas não
                  exportam como parecer oficial. */}
              <Section title="Documentos oficiais" description="Artefatos institucionais do parecer (DOCX/PDF) — só a versão emitida.">
                <OfficialDocumentPanel
                  businessDomain="parecer_juridico"
                  origin={workspaceId}
                  requireStatusForExport="emitido"
                  title="Documentos Oficiais do Parecer (DOCX/PDF)"
                />
              </Section>

              <Section title="Rastreabilidade" description="Linha do tempo, histórico e versões — auditável.">
                <div className="space-y-5">
                  <TimelinePanel timeline={ctx?.timeline ?? []} />
                  <OpinionHistory history={ctx?.history ?? []} versions={ctx?.versions ?? []} />
                </div>
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
