import React from "react";
import { trpc } from "../../lib/trpc";
import NewDirectProcurementWizard from "./NewDirectProcurementWizard";
import DirectProcurementOverview from "./DirectProcurementOverview";
import LegalBasisWorkspace from "./LegalBasisWorkspace";
import NeedCharacterizationWorkspace from "./NeedCharacterizationWorkspace";
import ProposalCollectionWorkspace from "./ProposalCollectionWorkspace";
import ContractJustificationWorkspace from "./ContractJustificationWorkspace";
import PriceJustificationWorkspace from "./PriceJustificationWorkspace";
import RequiredDocumentsWorkspace from "./RequiredDocumentsWorkspace";
import RatificationWorkspace from "./RatificationWorkspace";
import InstructionGovernanceCard from "./InstructionGovernanceCard";
import PublicationWorkspace from "./PublicationWorkspace";
import TimelinePanel from "./TimelinePanel";
import ConductionWorkspace from "./ConductionWorkspace";
import LegalOpinionPanel from "./LegalOpinionPanel";
import ContractorChoiceWorkspace from "./ContractorChoiceWorkspace";
import ReadOnlyNotice from "@/components/procurement/ReadOnlyNotice";
import ProcurementItemsWorkspace from "@/components/procurement/ProcurementItemsWorkspace";
import ItemIntelligenceWorkspace from "@/components/procurement/ItemIntelligenceWorkspace";
import { ContractingSubjectProvider } from "@/components/procurement/contractingSubjectScope";
import PreparatoryDocumentsSection from "./PreparatoryDocumentsSection";
import DirectInstructionDraftSection from "./DirectInstructionDraftSection";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import { Section } from "@/components/ui/Section";
import { statusLabel as contractStatusLabel } from "@/components/contract-workspace/labels";
import { contractHref, newContractFromDirectHref } from "@/components/contract-workspace/contractsEntry";
import { stageLabel, STAGE_CLASSES, STATUS_LABELS, STATUS_CLASSES, statusBasisNote, PROCUREMENT_TYPE_LABELS } from "./labels";

/**
 * DirectProcurementHome — REAL (tRPC).
 *
 * Página raiz do Business Domain Contratação Direta. Conduz o servidor por
 * Dispensa/Inexigibilidade num Workspace próprio. O Adaptive Process Engine
 * define as etapas; o parecer jurídico é solicitado ao Business Domain Parecer
 * Jurídico via Institutional Request Engine (sem duplicação).
 */

type View = "list" | "new";

export default function DirectProcurementHome() {
  const [view, setView] = React.useState<View>("list");
  const [workspaceId, setWorkspaceId] = React.useState("");

  const enabled = workspaceId.trim().length > 0;
  const { data, isLoading } = trpc.directProcurement.loadProcess.useQuery({ workspaceId }, { enabled });

  // PROMPT 13 / Frente G — mesmas regras de papel do backend: viewer só consulta; decisões institucionais exigem manager+.
  const { canAuthor, canEmit, readOnly } = useProcessPermissions();

  const ws = data?.workspace;

  const open = (id: string) => { setWorkspaceId(id); setView("list"); };

  if (!enabled) {
    return (
      <div className="space-y-6">
        {/* Micro-Polish: sem título duplicado — "Contratação Direta" já vem do PageHeader
            canônico. Aqui fica só o contexto operacional (posicionamento + alternador). */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-medium text-muted-foreground">Dispensa e Inexigibilidade — workspace próprio, fluxo adaptativo.</p>
          <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium">
            <button type="button" onClick={() => setView("list")} className={`rounded-md px-3 py-1 transition ${view === "list" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Processos</button>
            {canAuthor && <button type="button" onClick={() => setView("new")} className={`rounded-md px-3 py-1 transition ${view === "new" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Novo</button>}
          </div>
        </div>
        {view === "new" && canAuthor ? <NewDirectProcurementWizard onCreated={open} /> : <DirectProcurementOverview onOpen={setWorkspaceId} />}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => setWorkspaceId("")} className="text-xs font-medium text-primary">← Voltar aos processos</button>
        {ws && (
          <span className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STAGE_CLASSES[ws.currentStage] ?? STAGE_CLASSES.NEW}`}>{stageLabel(ws.currentStage)}</span>
            {/* R9 / SEM-064 — situação derivada dos ATOS REGISTRADOS (ledger/publicações), não do ponteiro de etapa. */}
            <span title={statusBasisNote(data?.statusBasis) ?? undefined} className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_CLASSES[ws.status] ?? STATUS_CLASSES.rascunho}`}>{STATUS_LABELS[ws.status] ?? ws.status}</span>
          </span>
        )}
      </header>

      {isLoading || !ws ? (
        <div className="h-40 animate-pulse rounded-lg bg-muted" />
      ) : (
        <>
          {readOnly && <ReadOnlyNotice />}
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">{ws.processNumber} — {PROCUREMENT_TYPE_LABELS[ws.procurementType] ?? ws.procurementType}</h2>
            <p className="text-xs text-muted-foreground">{ws.object}</p>
            <p className="mt-1 text-xs text-muted-foreground">Fundamento legal (preliminar): {ws.legalBasis || "a definir"}</p>
            {statusBasisNote(data?.statusBasis) && <p className="mt-1 text-xs text-muted-foreground">{statusBasisNote(data?.statusBasis)}</p>}
          </div>

          {/* DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — minuta da instrução pelo motor documental compartilhado (modelo institucional
              vinculado). Vem primeiro (MINUTA PRIMEIRO): elaborar não depende das seções abaixo, que completam a minuta, e não altera a etapa. */}
          <ContractingSubjectProvider kind="direta" object={ws.object}>
            <Section title="Instrução da contratação" description="Elabore a minuta com o que já está registrado. As seções abaixo completam o que faltar.">
              <DirectInstructionDraftSection workspaceId={ws.id} processNumber={ws.processNumber} canAuthor={canAuthor} />
            </Section>
          </ContractingSubjectProvider>

          {/* Fases institucionais do processo (agrupamento de NÍVEL 1) — reduz o efeito
              "vários formulários independentes" sem alterar componentes/mutações. */}
          <Section title="Fundamentação" description="Base legal, necessidade e justificativas.">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <LegalBasisWorkspace key={ws.legalBasis ?? ""} workspaceId={ws.id} procurementType={ws.procurementType as "dispensa" | "inexigibilidade"} currentBasis={ws.legalBasis} readOnly={!canAuthor} />
              <NeedCharacterizationWorkspace workspaceId={ws.id} />
              <ContractJustificationWorkspace workspaceId={ws.id} readOnly={!canAuthor} />
              <PriceJustificationWorkspace workspaceId={ws.id} readOnly={!canAuthor} evidenceDocuments={(data?.requiredDocuments ?? []).filter((d) => /^[0-9a-f]{64}$/.test(d.contentHash ?? ""))} />
            </div>
          </Section>

          {/* PROMPT 15 — mesmas capacidades da Licitação (itens, Itens Inteligentes, DFD/ETP/TR) sobre o sujeito TIPADO
              "Contratação Direta": o servidor confere o tipo contra o registro do órgão; nada de licitação artificial. */}
          <ContractingSubjectProvider kind="direta" object={ws.object}>
            <Section title="Itens da contratação" description="Itens, quantidades e análise técnica da especificação (Itens Inteligentes) — sem exigir pesquisa de preços.">
              <div className="space-y-5">
                <ProcurementItemsWorkspace processId={ws.id} />
                <ItemIntelligenceWorkspace processId={ws.id} />
              </div>
            </Section>
            <Section title="Documentos preparatórios" description="DFD, ETP e TR pelo mesmo motor documental — elaborar, importar documento existente e revisar.">
              <PreparatoryDocumentsSection workspaceId={ws.id} />
            </Section>
          </ContractingSubjectProvider>

          <Section title="Condução, propostas e escolha do contratado" description="Forma de condução, propostas recebidas (quando aplicável) e razão da escolha do contratado.">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <ConductionWorkspace key={data?.procedure ? `${data.procedure.procedureType}-${data.procedure.platform ?? ""}-${data.procedure.receiptMethod ?? ""}` : "none"} workspaceId={ws.id} procedure={data?.procedure ?? null} readOnly={!canAuthor} />
              {ws.flags.requiresProposalCollection && <ProposalCollectionWorkspace workspaceId={ws.id} proposals={data?.proposals ?? []} readOnly={!canAuthor} />}
              <ContractorChoiceWorkspace workspaceId={ws.id} procurementType={ws.procurementType as "dispensa" | "inexigibilidade"} proposals={data?.proposals ?? []} readOnly={!canAuthor} />
            </div>
          </Section>

          <Section title="Parecer e documentação" description="Parecer jurídico (solicitado ao setor jurídico) e documentos obrigatórios.">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <LegalOpinionPanel workspaceId={ws.id} requiresLegalOpinion={ws.flags.requiresLegalOpinion} readOnly={!canAuthor} />
              <RequiredDocumentsWorkspace workspaceId={ws.id} documents={data?.requiredDocuments ?? []} readOnly={!canAuthor} />
            </div>
          </Section>

          <Section title="Encerramento" description="Ratificação, geração dos documentos e declaração da divulgação.">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="space-y-5">
                <RatificationWorkspace workspaceId={ws.id} canDecide={canEmit} />
                <InstructionGovernanceCard workspaceId={ws.id} canDecide={canEmit} />
              </div>
              <PublicationWorkspace workspaceId={ws.id} publications={data?.publications ?? []} canPublish={canEmit} linkedContracts={data?.linkedContracts ?? []} />
            </div>
          </Section>

          <Section title="Contrato derivado" description="Contratos registrados a partir desta contratação (a minuta é preparada no módulo Contratos).">
            {(data?.linkedContracts ?? []).length === 0
              ? <p className="text-xs text-muted-foreground" data-testid="direct-linked-contracts-empty">Nenhum contrato derivado ainda. Depois da ratificação, crie o contrato a partir desta contratação no módulo Contratos (<a className="underline" href={newContractFromDirectHref(ws.id)}>abrir Contratos</a>).</p>
              : (
                <ul className="space-y-1" data-testid="direct-linked-contracts">
                  {(data?.linkedContracts ?? []).map((c) => (
                    <li key={c.id} className="rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground">Contrato {c.contractNumber} — situação: {contractStatusLabel(c.status)}. <a className="underline" href={contractHref(c.id)}>Abrir em Contratos</a></li>
                  ))}
                </ul>
              )}
          </Section>

          <Section title="Linha do tempo" description="Sequência auditável de eventos do processo.">
            <TimelinePanel timeline={data?.timeline ?? []} />
          </Section>
        </>
      )}
    </div>
  );
}
