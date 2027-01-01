import React, { useEffect, useRef, useState } from "react";
import { assessExecutionRegimeValue, executionRegimeParameterLabel, executionRegimeState, judgmentCriterionOptions, judgmentCriteriaForModality, isJudgmentCriterionIncompatible } from "@shared/editalParameterSemantics";
import ReadOnlyNotice from "./ReadOnlyNotice";
import { trpc } from "../../lib/trpc";
import { awaitReconciliation } from "@/lib/generationReconciliation";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import OfficialPromotionSection from "./OfficialPromotionSection";
import DemonstrativePriceNotice from "./DemonstrativePriceNotice";
import DraftEditor from "./DraftEditor";
import Disclosure from "./Disclosure";
import DocumentWorkbench from "./DocumentWorkbench";
import { useProcessCurrency } from "./useDocumentCurrency";
import { DRAFT_STATUS_LABEL, type WorkbenchStage } from "@/lib/documentWorkbench";
import GroundingNotice from "./GroundingNotice";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import RegenerationConfirmDialog from "./RegenerationConfirmDialog";
import RegenerationBlockedNotice from "./RegenerationBlockedNotice";
import { generationFollowUp, useGenerationFollowUp } from "./generationFollowUp";
import GenerationFollowUpNotice from "./GenerationFollowUpNotice";
import EditalTemplateBridgeCard from "./EditalTemplateBridgeCard";
import EditalPreparationPanel from "./EditalPreparationPanel";
import EditalPreflightCard from "./EditalPreflightCard";
import { useEditalPreparationState } from "./useEditalPreparationState";
import EditalGenerateCta from "./EditalGenerateCta";
import { ASSISTED_SOURCE_CHANGED_MESSAGE, assistedExecutionOf, EditalSuggestionList, isAssistedSourceChanged, useEditalAssistedDraft } from "./EditalAssistedDraft";
import { buildEditalReadiness, generationCta, publicationPending } from "@/lib/editalReadiness";
import { PublicationPendingNotice } from "./PublicationPendingNotice";
import { BudgetPendingNotice } from "./BudgetPendingNotice";
import EditalTemplateReviewPanel from "./EditalTemplateReviewPanel";
import { adoptsLegacyDraft, canRecomposeDraft, generateReady, reviewReadiness, type PreflightView, type ReviewStateView } from "@/lib/editalPreparation";
import type { StageTarget } from "@/lib/editalPreparation";
import {
  bridgeAllowsGeneration, definitionOf, pinForDefinition, withDefinitionLabel, composedTrCandidateId, composedTrDraftSelectionId, isPreliminaryTrPin, trDraftPinOf, trDraftSelectionId, trPinForUpdate, trPinOf, trPinsPayload, TR_DRAFT_SELECTION_PREFIX,
  TR_REQUIRED_MESSAGE, soleTrSelectionId, type TemplateResolutionView, type TrCandidateView, type TrDraftCandidateView, type TrReferencePin,
} from "@/lib/editalTemplateBridge";
import {
  editalParamsComplete, editalParamsDiffer, editalScopeToRecord, isEditalParametersChangedRefusal, isHumanEditRefusal,
  needsReplaceConfirmation, resolveEditalFormValues, planRegeneration,
  resolveEditalTextValues, editalTextProposal, editalTextOverwrites, editalTextPendingReview, type EditalTextParams,
  editalUnsavedParameters,
} from "./regenerationGuard";
import { DraftReviewNotice } from "./DraftReviewNotice";

const SOURCE_LABELS: Record<string, string> = {
  tr: "Termo de Referência (TR)", etp: "Estudo Técnico Preliminar (ETP)",
  dfd: "Documento de Formalização da Demanda (DFD)", itens: "Itens da contratação",
  criterio_julgamento: "Critério de julgamento", regime_contratacao: "Regime de contratação",
  objeto: "Objeto",
};
const labelSource = (k: string) => SOURCE_LABELS[k] ?? k;

/** PROMPT 14 — orientação do regime de execução coerente com a pendência (nunca "deixe em branco" e depois cobrar). */
function executionRegimeHint(state: ReturnType<typeof executionRegimeState>): string {
  if (state === "not_applicable") return "Não se aplica: o objeto é fornecimento de bens (art. 46 trata de obras e serviços). Nenhuma pendência é criada. Forma de adjudicação (por item/lote/global) não é regime de execução.";
  if (state === "pending") return "Aplicável e pendente: o objeto envolve serviço/obra — defina o regime de execução (art. 46). A minuta indica [REVISAR] até a definição.";
  return "Aplicabilidade a confirmar: o objeto não deixa claro se é fornecimento de bens (não se aplica) ou serviço/obra (art. 46). Forma de adjudicação não é regime de execução.";
}

/**
 * EditalWorkspace — REAL (wired to tRPC).
 *
 * UX: seleção guiada (modalidade + forma). A forma presencial exige motivação
 * (art. 17, § 2º): o sistema pode estruturar uma minuta de justificativa, mas ela
 * depende dos fatos do processo e não é garantia legal automática. Eletrônico exige
 * plataforma. O servidor valida e monta a MINUTA do edital — revisão e decisão são
 * humanas.
 *
 * PR-09 (SEM-009) — os parâmetros são DECISÃO HUMANA persistida por processo: o formulário HIDRATA os
 * parâmetros gravados no rascunho canônico (reviewableDraft.parameters) e NUNCA assume padrões (campos
 * vazios até a escolha explícita). "Gerar edital" usa os parâmetros persistidos (o servidor os lê); trocar
 * um parâmetro é ação explícita confirmada (atual × proposto). PR-09 (SEM-014) — regenerar sobre conteúdo
 * humano exige confirmação explícita (diálogo), e a versão atual fica preservada no histórico.
 *
 * R5 (0311) — critério de julgamento e regime de execução são FATOS institucionais persistidos no rascunho
 * canônico (como modalidade/forma/plataforma): hidratados do persistido, nunca pré-preenchidos com padrão;
 * não definidos ⇒ "requer revisão" ([REVISAR] na minuta). Edital aprovado/oficial ⇒ sem regeneração direta.
 */

type Modality =
  | "pregao"
  | "concorrencia"
  | "leilao"
  | "concurso"
  | "chamada_publica"
  | "credenciamento"
  | "registro_de_precos";
type Form = "eletronico" | "presencial";
type Platform =
  | "compras_gov"
  | "bll"
  | "licitanet"
  | "portal_proprio"
  | "outra";

const MODALITY_LABELS: Record<Modality, string> = {
  pregao: "Pregão",
  concorrencia: "Concorrência",
  leilao: "Leilão",
  concurso: "Concurso",
  chamada_publica: "Chamada Pública",
  credenciamento: "Credenciamento",
  registro_de_precos: "Registro de Preços",
};

const FORM_LABELS: Record<Form, string> = {
  eletronico: "Eletrônico",
  presencial: "Presencial",
};

const PLATFORM_LABELS: Record<Platform, string> = {
  compras_gov: "Compras.gov.br",
  bll: "BLL",
  licitanet: "LicitaNet",
  portal_proprio: "Portal próprio",
  outra: "Outra",
};

export type EditalWorkspaceProps = {
  processId?: string;
  /** Abre o TR do processo (onde os Parâmetros estruturados são confirmados). */
  onOpenTr?: () => void;
  /** Abre a etapa onde um dado é resolvido na origem (Itens, Pesquisa de Preços, DFD, TR). */
  onOpenStage?: (stage: StageTarget) => void;
  /** LICIGOV-FAST PR-1 — informa edição não salva ao processo (protege a troca de etapa). */
  onDirtyChange?: (dirty: boolean) => void;
};

export default function EditalWorkspace({
  processId = "",
  onOpenTr,
  onOpenStage,
  onDirtyChange,
}: EditalWorkspaceProps) {
  const [object, setObject] = useState("");
  // R9 / SEM-057 — edição não salva no DraftEditor bloqueia a emissão oficial.
  const [editorDirty, setEditorDirty] = useState(false);
  // PR-09 (SEM-009) — escolha EXPLÍCITA do usuário (null = não tocou). Sem padrão de useState: o valor
  // exibido é a escolha explícita OU o parâmetro PERSISTIDO (hidratação), nunca um default silencioso.
  const [proposed, setProposed] = useState<{ modality: Modality | null; form: Form | null; platform: Platform | null }>({
    modality: null, form: null, platform: null,
  });
  // R5 (0311) — critério/regime digitados (null = não tocou ⇒ exibe o persistido). Sem padrão.
  const [proposedText, setProposedText] = useState<EditalTextParams>({ judgmentCriterion: null, executionRegime: null });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const utils = trpc.useUtils();
  // Objeto pré-preenchido com o do processo (mesmo padrão do ETP/TR; sem reentrada de dado existente).
  const processQuery = trpc.procurementProcess.loadProcess.useQuery({ processId }, { enabled: !!processId });
  const processObject = processQuery.data?.process?.object ?? "";
  useEffect(() => { if (!object && processObject) setObject(processObject); }, [processObject]);
  // Frente A — objeto só conta como pendente depois que a PESSOA o editou (a hidratação acima nunca conta); a base passa a
  // ser o objeto usado na última geração (o rascunho gerado já o contém).
  const [objectEdited, setObjectEdited] = useState(false);
  const [objectUsed, setObjectUsed] = useState<string | null>(null);
  // Objeto da geração em curso: se a resposta se perder e a conclusão vier pelo acompanhamento, ele também vira a base.
  const objectSent = useRef<string | null>(null);

  const { key: editalKey, rotate: rotateEditalKey } = useIdempotencyKey();
  // C.4B.2 — leitura canônica RELOAD-SAFE do rascunho persistido (fonte única de verdade do conteúdo).
  // M8 (REG-A) — mesmo acompanhamento do TR/ETP: resposta perdida ou geração em voo ⇒ relê o rascunho persistido (sem reenviar).
  const followInterval = useRef<number | false>(false);
  const reviewable = trpc.procurementProcess.reviewableDraft.useQuery(
    { processId, kind: "edital" }, { enabled: !!processId, refetchInterval: () => followInterval.current },
  );
  const draft = reviewable.data?.draft ?? null;
  const draftAtRequest = useRef<{ contentHash?: string | null; updatedAt?: string | Date | null } | null>(null);
  const followUp = useGenerationFollowUp(draft, () => {
    if (objectSent.current !== null) setObjectUsed(objectSent.current);
    rotateEditalKey();
    if (processId) {
      utils.procurementProcess.editalSourceState.invalidate();
      utils.procurementProcess.editalTemplateReviewState.invalidate({ processId });
      utils.procurementProcess.editalTemplatePreflight.invalidate();
    }
  });
  followInterval.current = followUp.refetchInterval;
  useEffect(() => { if (followUp.following) void reviewable.refetch(); }, [followUp.following]);
  const persisted = draft?.parameters ?? null;
  // M8 — minuta INSTITUCIONAL já composta: o rascunho não grava modalidade/forma/plataforma (parâmetros legados), mas o
  // servidor recupera, somente leitura, o escopo e o TR oficial da composição (manifest + bindings). Só HIDRATA a tela —
  // nada é gravado; escopo ambíguo/ausente fica vazio e explicado (nenhum valor é presumido).
  const composed = draft?.composedContext ?? null;
  const composedParams = !persisted && composed?.scope
    ? { modality: composed.scope.modality as Modality, form: composed.scope.form as Form, platform: (composed.scope.platform ?? null) as Platform | null }
    : null;
  // C2 — escopo escolhido antes da 1ª geração (registrado no servidor): reabre a tela com ele. Ordem: persistido > minuta composta
  // > escolha registrada. Registrar é só guardar a escolha (não gera, não aprova, não publica).
  const scopeQuery = trpc.procurementProcess.editalScopeSelection.useQuery({ processId }, { enabled: !!processId });
  const recordedScope = (scopeQuery.data?.scope ?? null) as { modality: Modality; form: Form; platform: Platform | null } | null;
  const { hasRole, isLoading: roleLoading } = useOrgRole();
  const canRecordScope = !roleLoading && hasRole("operator");
  const [scopeNotice, setScopeNotice] = useState<string | null>(null);
  // Escolha cuja gravação falhou (ex.: CONFLICT): não é reenviada sozinha — só uma NOVA escolha explícita grava de novo.
  const [failedScopeKey, setFailedScopeKey] = useState<string | null>(null);
  const recordScope = trpc.procurementProcess.recordEditalScope.useMutation({
    // O resultado traz o valor e o hash vigentes: o cache passa a ser a base do próximo CAS (sem esperar a releitura).
    onSuccess: (r) => { utils.procurementProcess.editalScopeSelection.setData({ processId }, r.selection); setScopeNotice(null); },
    onError: (e, vars) => {
      setFailedScopeKey(JSON.stringify({ modality: vars.modality, form: vars.form, platform: vars.platform ?? null }));
      setScopeNotice(domainErrorMessage(e.message, "Não foi possível guardar a escolha de modalidade, forma e plataforma."));
      void utils.procurementProcess.editalScopeSelection.invalidate({ processId });
    },
  });
  // Modalidade informada na abertura do processo: só preenche a tela enquanto não há escolha do Edital; forma e plataforma seguem com a pessoa.
  const processModality = processQuery.data?.process?.modality;
  const processScope = !draft && processModality && Object.hasOwn(MODALITY_LABELS, processModality) ? { modality: processModality as Modality, form: null, platform: null } : null;
  const effective = resolveEditalFormValues<Modality, Form, Platform>(proposed, persisted ?? composedParams ?? recordedScope ?? processScope);
  const { modality, form, platform } = effective;
  const scopeToRecord = editalScopeToRecord<Modality, Form, Platform>({ effective, proposed, persisted, composed: composedParams, recorded: recordedScope });
  const scopeKey = scopeToRecord ? JSON.stringify(scopeToRecord) : null;
  useEffect(() => {
    // Uma gravação por vez: com outra em curso, espera; ao terminar, o efeito roda de novo com o hash já atualizado.
    // Sem nova tentativa automática em CONFLICT (outra pessoa alterou): a tela avisa e a próxima escolha registra sobre o valor relido.
    if (!scopeToRecord || !scopeQuery.isSuccess || !canRecordScope || recordScope.isPending || scopeKey === failedScopeKey) return;
    recordScope.mutate({ processId, ...scopeToRecord, expectedValueHash: scopeQuery.data?.valueHash ?? null });
  }, [scopeKey, scopeQuery.isSuccess, canRecordScope, recordScope.isPending, failedScopeKey]);
  const textValues = resolveEditalTextValues(proposedText, persisted);
  const textProposal = editalTextProposal(proposedText, persisted);
  const textPending = editalTextPendingReview(persisted, processObject || object);
  // Troca = sobrescrever fato decidido (núcleo diferente OU critério/regime definido trocado). Definir pela 1ª
  // vez um critério/regime ainda não definido NÃO é troca (sem confirmação de parâmetros).
  const paramsChanged = editalParamsDiffer(effective, persisted) || editalTextOverwrites(proposedText, persisted);
  const paramsComplete = editalParamsComplete(effective);
  const regenerationBlock = draft?.regenerationBlock ?? null;
  const describeParams = (
    v: { modality: Modality | null; form: Form | null; platform: Platform | null },
    t?: { judgmentCriterion?: string | null; executionRegime?: string | null } | null,
  ) =>
    [v.modality ? MODALITY_LABELS[v.modality] : "—", v.form ? FORM_LABELS[v.form] : "—",
      v.form === "eletronico" && v.platform ? PLATFORM_LABELS[v.platform] : null,
      t?.judgmentCriterion ? `critério: ${t.judgmentCriterion}` : null,
      executionRegimeParameterLabel(t?.executionRegime)].filter(Boolean).join(" / ");
  const effectiveText = {
    judgmentCriterion: textProposal.judgmentCriterion ?? persisted?.judgmentCriterion ?? null,
    executionRegime: textProposal.executionRegime ?? persisted?.executionRegime ?? null,
  };

  // P0 — estado de desatualização das fontes (SOURCE_CHANGED): read-only. Com parâmetros persistidos o
  // servidor calcula a staleness contra ELES (a proposta da UI não acende/apaga o alerta).
  const sourceState = trpc.procurementProcess.editalSourceState.useQuery(
    {
      processId, object: object.trim() || "-",
      modality: modality ?? undefined, form: form ?? undefined,
      platform: form === "eletronico" ? platform ?? undefined : undefined,
    },
    { enabled: !!processId && !!object.trim() },
  );
  // Bridge Edital → modelo institucional: a resolução e o motor são do SERVIDOR; aqui só se exibe e se confirma o TR exato.
  const coreComplete = !!modality && !!form && (form !== "eletronico" || !!platform);
  const resolutionQuery = trpc.procurementProcess.editalTemplateResolution.useQuery(
    { processId, modality: modality ?? undefined, form: form ?? undefined, platform: form === "eletronico" ? platform ?? undefined : undefined },
    { enabled: !!processId && coreComplete },
  );
  const resolution = (coreComplete ? resolutionQuery.data : undefined) as TemplateResolutionView | undefined;
  const bound = resolution?.status === "BOUND";
  // PORT-04 — documento que define o objeto neste Edital (Anexo I), calculado no servidor: TR ou Projeto Básico, ou decisão ainda pendente.
  const definition = definitionOf(resolution);
  const definitionKind = definition.kind;
  const docLabel = (text: string) => withDefinitionLabel(text, definitionKind);
  // Frente A — editor não salvo OU parâmetros escolhidos e ainda não gravados ⇒ a saída da etapa/tela pede confirmação.
  const paramsUnsaved = editalUnsavedParameters<Modality, Form, Platform>({
    effective, proposed, baseline: persisted ?? composedParams ?? recordedScope,
    proposedText, persistedText: persisted, textEditable: !bound && coreComplete && !!resolution,
    objectEdited, object, objectBaseline: objectUsed ?? processObject,
  });
  useEffect(() => { onDirtyChange?.(editorDirty || paramsUnsaved); }, [editorDirty, paramsUnsaved, onDirtyChange]);
  // PR #288: com modelo vinculado a CertameConfig é a ÚNICA autoridade do critério; o campo legado vira resumo somente leitura.
  const certameQuery = trpc.procurementProcess.certameConfig.useQuery(
    { processId, modality: modality ?? undefined, form: form ?? undefined, platform: form === "eletronico" ? platform ?? undefined : undefined },
    { enabled: !!processId && bound },
  );
  const certameCriterion = certameQuery.data?.status === "READY"
    ? (certameQuery.data.fields.find((f) => f.name === "julgamento.criterioJulgamento")?.value as string | undefined) ?? null
    : null;
  const trQuery = trpc.procurementProcess.editalTrCandidates.useQuery({ processId, kind: definitionKind ?? "TR" }, { enabled: !!processId && bound && !!definitionKind });
  const trCandidates = (bound && definitionKind ? trQuery.data ?? [] : []) as TrCandidateView[];
  const [selectedTrId, setSelectedTrId] = useState<string | null>(null);
  // Mudou o documento que define o objeto ⇒ a escolha anterior era de outro documento e não vale mais.
  useEffect(() => { setSelectedTrId(null); }, [definitionKind]);
  // M8 — sem escolha explícita, reabre com o TR oficial EXATO usado na composição, só se ele ainda for o vigente
  // (mesmo documento, versão e hash). Versão superada ⇒ nada é escolhido automaticamente (aviso abaixo).
  // PROMPT 14.3 — minuta vigente do TR como opção PRELIMINAR (compor a minuta do Edital antes da emissão do TR; nunca emissível).
  const trDraftQuery = trpc.procurementProcess.editalTrDraftCandidate.useQuery({ processId, kind: definitionKind ?? "TR" }, { enabled: !!processId && bound && !!definitionKind });
  const trDraft = (bound && definitionKind ? trDraftQuery.data ?? null : null) as TrDraftCandidateView | null;
  // Documento usado na minuta atual: só serve de base se ainda for o que define o objeto (a troca TR × Projeto Básico zera a base anterior).
  const composedBase = composed && (!composed.definitionKind || composed.definitionKind === definitionKind) ? composed : null;
  const composedTrId = composedTrCandidateId(trCandidates, composedBase?.trPin ?? null);
  const composedDraftId = composedTrDraftSelectionId(trDraft, composedBase?.trPreliminaryPin ?? null);
  // Sem escolha e sem minuta composta sobre outro TR: a referência inequívoca já vem selecionada (visível e trocável). Minuta composta sobre
  // versão superada não ganha outra em silêncio: os avisos abaixo pedem a escolha.
  // Leitura que falhou ou contexto não recuperado também não autoriza escolher pela pessoa.
  const composedUnknown = !!draft && !persisted && !composed;
  const trKnown = reviewable.isSuccess && trQuery.isSuccess && trDraftQuery.isSuccess && !composedUnknown && !composedBase?.trPin && !composedBase?.trPreliminaryPin;
  const soleTrId = trKnown ? soleTrSelectionId(trCandidates, trDraft) : null;
  const effectiveTrId = selectedTrId ?? composedTrId ?? composedDraftId ?? soleTrId;
  // PROMPT 14.3.1 (Frente C) — ciência de minuta DEVOLVIDA presa à seleção exata (id + versão + hash): outra seleção/versão zera.
  const [returnedAckFor, setReturnedAckFor] = useState<string | null>(null);
  const returnedAck = !!effectiveTrId && returnedAckFor === effectiveTrId;
  const trPin: TrReferencePin | null = pinForDefinition<TrReferencePin>(effectiveTrId?.startsWith(TR_DRAFT_SELECTION_PREFIX)
    ? (trDraft && trDraftSelectionId(trDraft) === effectiveTrId ? trDraftPinOf(trDraft, returnedAck) : null)
    : trPinOf(trCandidates.find((c) => c.documentId === effectiveTrId)), definitionKind);
  const bridgeGate = bridgeAllowsGeneration(resolution, trPin, trCandidates.some((c) => c.current) || !!trDraftPinOf(trDraft, true));
  // Modelo que admite minuta sem o documento do Anexo I (lacuna explícita) e nenhum documento a escolher, já conferido no servidor.
  const documentAbsent = bound && !trPin && definition.state !== "FIXED" && bridgeGate.allowed && !selectedTrId && (!definitionKind || (trQuery.isSuccess && trDraftQuery.isSuccess));
  const baseReady = !!trPin || documentAbsent;
  const boundParams = { modality: modality ?? undefined, form: form ?? undefined, platform: form === "eletronico" ? platform ?? undefined : undefined };
  // Preflight SOMENTE LEITURA (mesma revisão/fontes/composer da geração): o botão só é operacional com READY (o backend segue fail-closed).
  const preflightQuery = trpc.procurementProcess.editalTemplatePreflight.useQuery(
    { processId, ...boundParams, ...trPinsPayload(trPin) },
    { enabled: !!processId && bound && baseReady },
  );
  const preflight = (bound && baseReady ? preflightQuery.data : undefined) as PreflightView | undefined;
  const genReady = generateReady(bound, baseReady, preflight);
  // Prontidão (view-model puro sobre o MESMO estado da preparação — uma única requisição): define quem tem o protagonismo (Resolver pendências × Gerar).
  const { state: preparationState } = useEditalPreparationState(processId, boundParams, trPin, bound);
  const cta = bound && preparationState ? generationCta(buildEditalReadiness(preparationState), genReady) : null;
  const publicationPendingView = publicationPending(bound ? preparationState : null);
  const blockedReason = bound ? (cta?.generateDisabledReason ?? (!genReady.ready ? genReady.reason : undefined)) : undefined;
  const generateBlockedReason = blockedReason && docLabel(blockedReason);
  const reviewQuery = trpc.procurementProcess.editalTemplateReviewState.useQuery({ processId }, { enabled: !!processId });
  const templateReviewBlockers = reviewReadiness(reviewQuery.data as ReviewStateView | undefined).blockers;
  const generateNotice = trpc.procurementProcess.generateNotice.useMutation({
    // Recusas governadas (conteúdo humano / troca de parâmetros sem confirmação) ⇒ diálogo; nada gravado.
    onError: (e) => {
      if (isHumanEditRefusal(e.message) || isEditalParametersChangedRefusal(e.message)) { setConfirmOpen(true); return; }
      if (generationFollowUp(e.data?.code, e.message) === "follow") followUp.start(draftAtRequest.current);
    },
    onSuccess: (data, vars) => {
      setConfirmOpen(false);
      setObjectUsed(vars.object);
      // Rascunho institucional não persiste parâmetros legados: mantém a escolha atual na tela (nada a "voltar a exibir").
      if (data.generationMode !== "INSTITUTIONAL_TEMPLATE") {
        setProposed({ modality: null, form: null, platform: null }); // volta a exibir o persistido
        setProposedText({ judgmentCriterion: null, executionRegime: null });
      }
      rotateEditalKey();
      // C5 — a mutação só deixa de estar pendente quando as consultas já refletem a nova versão (botão não reabilita antes).
      if (processId) {
        return awaitReconciliation([
          utils.procurementProcess.reviewableDraft.invalidate({ processId, kind: "edital" }),
          // PROMPT 11 / GOV-012 — bloqueios de emissão recalculados logo após a geração (antes só ao recarregar a tela).
          utils.procurementProcess.officialSummary.invalidate({ processId, kind: "edital" }),
          utils.procurementProcess.editalSourceState.invalidate(),
          utils.procurementProcess.editalTemplateReviewState.invalidate({ processId }),
          utils.procurementProcess.editalTemplatePreflight.invalidate(),
        ]);
      }
    },
  });

  // Recomposição governada: Revisão 2 (capability) ou, na Revisão 1, minuta desatualizada pelas fontes (R3). O servidor reaplica a regra.
  // HOM20-PERSIST-01 — minuta do gerador anterior: o MESMO hash visto adota o modelo (nova versão; a anterior fica no histórico).
  const recomposeHash = canRecomposeDraft(preparationState, reviewQuery.data as ReviewStateView | undefined)
    || adoptsLegacyDraft(draft, reviewQuery.data as ReviewStateView | undefined) ? draft?.contentHash : undefined;
  // MINUTA ASSISTIDA — a proposta usada na minuta atual acompanha a recomposição; a confirmação de substituição repete o MESMO pedido.
  const assisted = useEditalAssistedDraft(processId);
  const keptExecution = bound ? assistedExecutionOf(reviewQuery.data as ReviewStateView | undefined) : null;
  const pendingRequest = useRef<{ execution: string | null; okText?: string; pin?: TrReferencePin | null }>({ execution: null });
  const [assisting, setAssisting] = useState(false);
  // Sem o estado da minuta atual não se sabe se ela tem sugestões: recompor agora poderia retirá-las sem aviso.
  const reviewUnknown = bound && !!draft && !reviewQuery.data;
  // A IA demora: ao terminar vale a minuta de AGORA (edição salva no intervalo exige confirmação para ser substituída).
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const handleGenerate = (confirmed = false, execution: string | null = keptExecution, okText?: string, updatePin?: TrReferencePin | null) => {
    if (!processId || !object.trim() || !paramsComplete) return;
    objectSent.current = object.trim();
    if (bound) {
      // Motor institucional (decidido pelo servidor): o TR oficial EXATO confirmado segue no payload; sem confirmação ⇒ nada é enviado.
      const pin = updatePin ?? trPin;
      if ((!pin && !documentAbsent) || regenerationBlock) return;
      pendingRequest.current = { execution, okText, pin: updatePin };
      if (!okText) assisted.setNotice(null);
      // Sugestões entrando ou saindo ⇒ a minuta vista sempre segue no pedido (o servidor decide se recompõe).
      const seenHash = updatePin !== undefined || execution !== null || keptExecution !== null ? latestDraft.current?.contentHash : recomposeHash;
      draftAtRequest.current = draft;
      followUp.clear();
      generateNotice.mutate({
        processId, object: object.trim(),
        modality: modality ?? undefined, form: form ?? undefined, platform: form === "eletronico" ? platform ?? undefined : undefined,
        ...trPinsPayload(pin), idempotencyKey: editalKey,
        // Rascunho já composto E revisão com a capability (derivada do catálogo): o hash que a pessoa viu habilita a RECOMPOSIÇÃO governada
        // (nova versão; o anterior fica no histórico). Edição humana ⇒ o servidor recusa e a tela pede confirmação (confirmReplace).
        // O SERVIDOR é a autoridade: sem a capability ele ignora estes campos (comportamento legado).
        ...(seenHash ? { expectedContentHash: seenHash } : {}),
        ...(confirmed && seenHash ? { confirmReplace: true } : {}),
        ...(execution ? { aiExecutionIds: [execution] } : {}),
      }, {
        onSuccess: () => { assisted.forgetUnused(); if (execution === null) assisted.clearSet(); if (okText) assisted.setNotice({ kind: "ok", text: okText }); },
        onError: (e) => { if (isAssistedSourceChanged(e.message)) assisted.forgetUnused(); },
      });
      return;
    }
    // Decisão PURA antes de qualquer chamada (bloqueado ⇒ nada; confirmação ⇒ diálogo; cancelar = zero efeito).
    const plan = planRegeneration({
      confirmed, needsReplace: needsReplaceConfirmation(draft), parameterChange: paramsChanged, block: regenerationBlock,
    });
    if (plan === "blocked") return;
    if (plan === "confirm") { setConfirmOpen(true); return; }
    draftAtRequest.current = draft;
    followUp.clear();
    generateNotice.mutate({
      processId,
      object: object.trim(),
      // Parâmetros persistidos são lidos NO SERVIDOR: só envia proposta na 1ª decisão ou na troca explícita.
      ...(persisted && !paramsChanged ? {} : {
        modality: modality ?? undefined,
        form: form ?? undefined,
        platform: form === "eletronico" ? platform ?? undefined : undefined,
      }),
      // R5 — critério/regime: só os digitados e diferentes do persistido (vazio nunca apaga o definido).
      ...textProposal,
      confirmParameterChange: paramsChanged && confirmed ? true : undefined,
      confirmReplace: confirmed && needsReplaceConfirmation(draft) ? true : undefined,
      expectedContentHash: draft?.contentHash,
      idempotencyKey: editalKey,
    });
  };

  const handleAssist = async () => {
    if (!bound || !baseReady || assisting) return;
    setAssisting(true);
    try {
      const answer = await assisted.request({ ...boundParams, ...trPinsPayload(trPin) });
      if (!answer) return;
      const { set, why } = answer;
      if (!set) {
        // Sem IA a minuta sai com os dados do processo; a que já existe não é tocada.
        if (latestDraft.current) assisted.setNotice({ kind: "error", text: `${why} A minuta atual foi mantida.` });
        else handleGenerate(false, null, `Minuta elaborada só com os dados do processo, sem sugestões da IA. ${why}`);
        return;
      }
      const n = set.proposals.length;
      if (n === 0 && latestDraft.current) { assisted.setNotice({ kind: "ok", text: "A IA não encontrou o que propor. A minuta atual foi mantida." }); return; }
      handleGenerate(false, n > 0 ? set.assistedDraftId ?? null : null, n > 0
        ? `Minuta assistida elaborada com ${n} ${n === 1 ? "sugestão marcada" : "sugestões marcadas"} para conferência. Nada foi registrado no processo.`
        : "A IA não encontrou o que propor; a minuta foi elaborada só com os dados do processo.");
    } finally { setAssisting(false); }
  };

  // ── Atualização em um clique (recomposição canônica, sem IA) ──
  const currency = useProcessCurrency(processId).documents?.find((c) => c.kind === "edital") ?? null;
  const outdated = currency?.state === "OUTDATED";
  const updatePin = trPin ?? (selectedTrId ? null : pinForDefinition(trPinForUpdate(trCandidates, trDraft, composedBase?.trPreliminaryPin ?? null), definitionKind));
  const updateReady = !!updatePin || documentAbsent;
  const updateBlocked = regenerationBlock ? "Este Edital já foi aprovado: a atualização exige nova revisão."
    : bound && (trQuery.isError || trDraftQuery.isError || reviewQuery.isError) ? docLabel("Não foi possível ler o TR de base ou o estado desta minuta. Recarregue a página.")
    : !updateReady && bound && trQuery.isSuccess && trDraftQuery.isSuccess ? docLabel("Escolha o TR que serve de base em “Base do Edital e elaboração”, mais abaixo.")
    : !paramsComplete || !object.trim() ? "Confira modalidade, forma e plataforma em “Base do Edital e elaboração”, mais abaixo." : null;
  const updating = generateNotice.isPending || followUp.following;
  const update = canRecordScope && bound && draft && currency?.composedByTemplate ? {
    busy: updating || assisting || reviewUnknown || !updateReady && !updateBlocked, waiting: !updating && !assisting, blocked: updateBlocked,
    // Sugestão que não pode mais ser reaproveitada sai (o alerta já disse antes do clique); a reaproveitável continua na minuta.
    run: () => { if (updateReady) handleGenerate(false, currency.suggestions?.reusable === false ? null : keptExecution, "Minuta atualizada com as fontes atuais; a versão anterior fica no histórico.", updatePin); },
  } : null;

  // Com minuta, base, decisões e conferências ficam recolhidas; sem minuta, a base vem aberta.
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);
  const [prepOpen, setPrepOpen] = useState<boolean | null>(null);
  const [checksOpen, setChecksOpen] = useState(false);
  const openPreparation = () => { setPrepOpen(true); window.setTimeout(() => document.getElementById("edital-preparacao")?.scrollIntoView({ block: "start" }), 0); };
  // Atalhos internos ("Resolver pendências", "Escolher TR") apontam para dentro dos blocos recolhidos: abrem antes de navegar.
  const openForAnchor = (e: React.MouseEvent) => { if ((e.target as HTMLElement).closest?.('a[href^="#"]')) { setSetupOpen(true); setPrepOpen(true); } };

  const actionAlerts = (
    <>
        {composedBase?.trPreliminaryPin && trCandidates.length > 0 && !trPin && <p role="status" data-testid="edital-official-tr-available" className="rounded-lg border border-border bg-card px-4 py-2 text-sm">{docLabel("Esta minuta foi feita com a minuta do TR, e agora há TR emitido. Escolha-o em “Base do Edital e elaboração”, mais abaixo, e atualize o Edital.")}</p>}
        {assisted.notice && <p role={assisted.notice.kind === "error" ? "alert" : "status"} data-testid="edital-assisted-notice" className={`text-xs ${assisted.notice.kind === "error" ? "text-destructive" : "text-green-700 dark:text-green-300"}`}>{assisted.notice.text}</p>}
        <RegenerationBlockedNotice documentLabel="Edital" block={regenerationBlock} />
        <GenerationFollowUpNotice status={followUp.status} documentLabel="Edital" onCheckAgain={() => { followUp.restart(); void reviewable.refetch(); }} />
        {generateNotice.isError && !isHumanEditRefusal(generateNotice.error.message) && !isEditalParametersChangedRefusal(generateNotice.error.message)
          && followUp.status === "idle" && generationFollowUp(generateNotice.error.data?.code, generateNotice.error.message) === "error" && (
          <p className="text-sm text-destructive">
            {isAssistedSourceChanged(generateNotice.error.message) ? ASSISTED_SOURCE_CHANGED_MESSAGE : domainErrorMessage(generateNotice.error.message, "Falha ao gerar o edital.")}
          </p>
        )}
    </>
  );
  const setup = (
    <>
      <fieldset disabled={!canRecordScope} className="min-w-0 space-y-4">
        <label className="flex flex-col text-sm">
          <span className="mb-1 font-medium text-foreground">Objeto</span>
          <input
            type="text"
            value={object}
            onChange={(e) => { setObjectEdited(true); setObject(e.target.value); }}
            placeholder="Registro de preços para materiais de expediente"
            className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col text-sm">
            <span className="mb-1 font-medium text-foreground">Modalidade</span>
            <select
              value={modality ?? ""}
              onChange={(e) => setProposed((p) => ({ ...p, modality: (e.target.value || null) as Modality | null }))}
              className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <option value="" disabled>Selecione a modalidade</option>
              {(Object.keys(MODALITY_LABELS) as Modality[]).map((m) => (
                <option key={m} value={m}>
                  {MODALITY_LABELS[m]}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col text-sm">
            <span className="mb-1 font-medium text-foreground">Forma</span>
            <select
              value={form ?? ""}
              onChange={(e) => setProposed((p) => ({ ...p, form: (e.target.value || null) as Form | null }))}
              className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <option value="" disabled>Selecione a forma</option>
              {(Object.keys(FORM_LABELS) as Form[]).map((f) => (
                <option key={f} value={f}>
                  {FORM_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {form === "presencial" ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            <strong>Justificativa sujeita à revisão.</strong> Confira a motivação da forma presencial
            incluída na minuta e complete-a com os fatos do processo antes da emissão.
          </div>
        ) : form === "eletronico" ? (
          <label className="flex flex-col text-sm sm:max-w-xs">
            <span className="mb-1 font-medium text-foreground">Plataforma</span>
            <select
              value={platform ?? ""}
              onChange={(e) => setProposed((p) => ({ ...p, platform: (e.target.value || null) as Platform | null }))}
              className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <option value="" disabled>Selecione a plataforma</option>
              {(Object.keys(PLATFORM_LABELS) as Platform[]).map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {/* R5 (0311) — critério de julgamento / regime de execução: fatos institucionais persistidos (sem padrão). */}
        {bound ? (
          <div className="space-y-1 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm" aria-label="Critério e regime (resumo)" data-legacy-params="readonly">
            <p><span className="font-medium text-foreground">Critério de julgamento:</span>{" "}
              {certameCriterion ? <strong>{certameCriterion}</strong> : <span className="text-amber-700 dark:text-amber-300">defina na Configuração do certame (Preparação do Edital, abaixo)</span>}
            </p>
            <p className="text-xs text-muted-foreground">
              Com modelo institucional vinculado, o critério é decidido UMA vez na Configuração do certame; este resumo é somente leitura.
              {persisted?.judgmentCriterion ? <> Valor legado do cabeçalho (apenas histórico, não usado pelo modelo): {persisted.judgmentCriterion}.</> : null}
              {" "}O regime de execução não é variável do modelo institucional{persisted?.executionRegime ? <> (histórico legado: {persisted.executionRegime})</> : null}.
            </p>
          </div>
        ) : !coreComplete || !resolution ? (
          // Homologação visual M8 (P1): antes de saber se há modelo institucional vinculado, não se pede critério/regime
          // do caminho legado — evita dois fluxos paralelos. Pregão + Eletrônico + BLL leva ao modelo do órgão quando vinculado.
          <p className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground" data-testid="edital-flow-hint">
            Escolha modalidade, forma{form === "eletronico" ? " e plataforma" : ""}. Quando o órgão tem modelo institucional vinculado para a escolha
            (ex.: Pregão · Eletrônico · BLL), o Edital é preparado pelo modelo: critério de julgamento e demais decisões ficam na
            Preparação do Edital, uma vez. Nenhum padrão é assumido.
          </p>
        ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col text-sm">
            <span className="mb-1 font-medium text-foreground">Critério de julgamento</span>
            {/* PROMPT 14 — opções CONTROLADAS e compatíveis com a modalidade (art. 33); nenhuma pré-selecionada. Valor legado
                fora da lista é preservado como opção (nunca apagado em silêncio). */}
            <select
              value={textValues.judgmentCriterion}
              onChange={(e) => setProposedText((t) => ({ ...t, judgmentCriterion: e.target.value }))}
              data-testid="judgment-criterion"
              className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <option value="">Selecione (definido pela Administração — art. 33)</option>
              {judgmentCriterionOptions(modality, textValues.judgmentCriterion).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {isJudgmentCriterionIncompatible(modality, textValues.judgmentCriterion) && (
              <span className="mt-1 text-xs text-amber-700 dark:text-amber-300" role="note" data-testid="judgment-criterion-invalid">
                {judgmentCriteriaForModality(modality).length === 0
                  ? "A modalidade escolhida não tem critério de julgamento mapeado — defina a modalidade adequada."
                  : "Critério não admitido para a modalidade escolhida (art. 6º e art. 33). Um valor já registrado é preservado, mas a minuta o marcará para revisão; um novo valor inválido é recusado."}
              </span>
            )}
            {!textValues.judgmentCriterion.trim() && (
              <span className="mt-1 text-xs text-amber-700 dark:text-amber-400">Não definido — requer revisão ([REVISAR] na minuta).</span>
            )}
          </label>
          <label className="flex flex-col text-sm">
            <span className="mb-1 font-medium text-foreground">Regime de execução</span>
            <input
              type="text"
              maxLength={100}
              value={textValues.executionRegime}
              onChange={(e) => setProposedText((t) => ({ ...t, executionRegime: e.target.value }))}
              placeholder="Obras/serviços: ex. empreitada por preço unitário (art. 46)"
              className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            />
            {/* PROMPT 11 / GOV-006 — regime de execução (art. 46) ≠ forma de adjudicação; em fornecimento de bens não se aplica. */}
            {assessExecutionRegimeValue(textValues.executionRegime).kind === "adjudication_value" ? (
              <span className="mt-1 text-xs text-amber-700 dark:text-amber-300" role="note">{(assessExecutionRegimeValue(textValues.executionRegime) as { message: string }).message}</span>
            ) : !textValues.executionRegime.trim() && (
              <span className="mt-1 text-xs text-muted-foreground" data-testid="execution-regime-state">{executionRegimeHint(executionRegimeState({ value: null, object: processObject || object }))}</span>
            )}
          </label>
        </div>
        )}
        {!bound && (["judgmentCriterion", "executionRegime"] as const).some((k) => proposedText[k]?.trim() === "" && !!persisted?.[k]) && (
          <p className="text-xs text-muted-foreground">
            Um parâmetro já definido não é apagado ao deixar o campo vazio — o valor definido é mantido.
          </p>
        )}

        {/* PR-09 (SEM-009) — origem dos parâmetros: persistidos × proposta (troca = ação explícita). */}
        {persisted && !paramsChanged && (
          <p className="text-xs text-muted-foreground">
            Parâmetros definidos para este Edital: {describeParams(persisted, persisted)}.
            {textPending.length > 0 && (
              <> Requer revisão (não definido): {textPending.map((k) => (k === "judgmentCriterion" ? "critério de julgamento" : "regime de execução")).join(", ")}.</>
            )}
          </p>
        )}
        {persisted && paramsChanged && (
          <div className="rounded-lg border border-orange-500/40 bg-orange-500/10 px-4 py-3 text-sm text-orange-800 dark:text-orange-300" role="status">
            <strong>Troca de parâmetros.</strong> Atual: {describeParams(persisted, persisted)} → proposto: {describeParams(effective, effectiveText)}.
            A troca só é aplicada ao gerar, com confirmação.{" "}
            <button
              type="button" className="underline"
              onClick={() => { setProposed({ modality: null, form: null, platform: null }); setProposedText({ judgmentCriterion: null, executionRegime: null }); }}
            >
              Manter os parâmetros atuais
            </button>
          </div>
        )}
        {composedParams && proposed.modality === null && proposed.form === null && proposed.platform === null && (
          <p className="text-xs text-muted-foreground" data-testid="edital-composed-context">
            Modalidade, forma e plataforma recuperadas da minuta já composta pelo modelo institucional.
          </p>
        )}
        {!persisted && composed && !composed.scope && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {composed.scopeStatus === "AMBIGUOUS"
              ? "A revisão do modelo usada nesta minuta está vinculada a mais de um escopo: selecione modalidade, forma e plataforma — nenhuma é presumida."
              : "Não foi possível identificar o escopo usado nesta minuta: selecione modalidade, forma e plataforma — nenhuma é presumida."}
          </p>
        )}
        {scopeNotice && <p role="alert" className="text-xs text-destructive" data-testid="edital-scope-notice">{scopeNotice}</p>}
        {!persisted && !composedParams && recordedScope && proposed.modality === null && proposed.form === null && proposed.platform === null && (
          <p className="text-xs text-muted-foreground" data-testid="edital-recorded-scope">
            Modalidade, forma e plataforma escolhidas anteriormente para este processo (o Edital ainda não foi gerado).
          </p>
        )}
        {processScope && !recordedScope && proposed.modality === null && (
          <p className="text-xs text-muted-foreground" data-testid="edital-process-modality">Modalidade informada na abertura do processo. Você pode alterá-la.</p>
        )}
        {!persisted && !composedParams && !paramsComplete && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Defina modalidade, forma{form === "eletronico" ? " e plataforma" : ""} para gerar — nenhum padrão é assumido.
          </p>
        )}

        {coreComplete && (
          <EditalTemplateBridgeCard
            resolution={resolution} candidates={trCandidates} selectedTrId={effectiveTrId} onSelectTr={setSelectedTrId}
            candidatesLoading={bound && (trQuery.isLoading || trDraftQuery.isLoading)} draftCandidate={trDraft}
            returnedDraftAcknowledged={returnedAck} onAcknowledgeReturnedDraft={(ack) => setReturnedAckFor(ack ? effectiveTrId : null)}
            soleSelection={!!effectiveTrId && effectiveTrId === soleTrId && !selectedTrId}
          />
        )}
        {!bridgeGate.allowed && bridgeGate.reason && resolution?.status === "BOUND" && !(coreComplete && trCandidates.length === 0 && bridgeGate.reason === TR_REQUIRED_MESSAGE) && <p className="text-xs text-amber-700 dark:text-amber-400">{bridgeGate.reason}</p>}
        {bound && selectedTrId?.startsWith(TR_DRAFT_SELECTION_PREFIX) && !trPin && !(trDraft && trDraftSelectionId(trDraft) === selectedTrId) && (
          <p role="alert" data-testid="edital-tr-preliminary-selection-stale" className="text-xs text-destructive">
            {docLabel("A minuta do TR selecionada foi alterada depois da sua escolha. Selecione novamente a versão atual da minuta do TR (ou o TR oficial emitido) — nenhuma versão é escolhida automaticamente.")}
          </p>
        )}
        {bound && !selectedTrId && composedBase?.trPreliminaryPin && !composedDraftId && (
          <p role="status" data-testid="edital-tr-preliminary-stale" className="text-xs text-amber-700 dark:text-amber-400">
            {docLabel(`Esta minuta foi composta sobre a minuta preliminar do TR (versão ${composedBase.trPreliminaryPin.revision}), que foi alterada desde então. Selecione a versão atual da minuta do TR ou o TR oficial emitido e recomponha — nenhuma versão é escolhida automaticamente.`)}
          </p>
        )}
        {bound && isPreliminaryTrPin(trPin) && trCandidates.some((c) => c.current) && (
          <p role="status" className="text-xs text-amber-700 dark:text-amber-400">{docLabel("Há TR oficial emitido para este processo: para emitir o Edital, selecione-o e recomponha a minuta.")}</p>
        )}
        {bound && !selectedTrId && composedBase?.trPin && !composedTrId && trCandidates.length > 0 && (
          <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
            {docLabel(`Esta minuta foi composta sobre o TR oficial v${composedBase.trPin.version}, que não é mais a versão vigente. Selecione o TR oficial exato para a nova composição — nenhuma versão é escolhida automaticamente.`)}
          </p>
        )}
        {bound && selectedTrId && trCandidates.some((c) => c.documentId === selectedTrId && !c.current) && (
          <p role="alert" className="text-xs text-destructive">{docLabel("O TR oficial selecionado foi substituído por uma versão mais recente. Selecione o TR oficial exato novamente — nenhuma versão é escolhida automaticamente.")}</p>
        )}
        {/* CTA: com pendências, o protagonismo é "Resolver pendências"; a geração existe, desabilitada, com o motivo visível. */}
        {canRecordScope && <EditalGenerateCta
          cta={cta} bound={bound} pending={generateNotice.isPending} reason={generateBlockedReason ?? (reviewUnknown ? "Aguardando o estado da minuta atual. Se demorar, recarregue a página." : undefined)} onGenerate={() => handleGenerate()}
          disabled={!processId || !object.trim() || !paramsComplete || assisting || reviewUnknown || generateNotice.isPending || followUp.following || !bridgeGate.allowed || !genReady.ready || !!regenerationBlock}
          assist={bound ? {
            pending: assisting || (generateNotice.isPending && !!generateNotice.variables?.aiExecutionIds?.length && generateNotice.variables.aiExecutionIds[0] !== keptExecution),
            hasSuggestions: keptExecution !== null, onAssist: () => void handleAssist(),
            onRemove: () => handleGenerate(false, null, "Sugestões da IA retiradas da minuta; a versão anterior fica no histórico."),
          } : null}
        />}
        {!processId && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Selecione um processo para gerar o edital.
          </p>
        )}
      </fieldset>
    </>
  );
  const preparation = (
    <>
      {bound && (
        <fieldset disabled={!canRecordScope} aria-label="Preparação do Edital" className="min-w-0 space-y-4">
          <EditalPreparationPanel processId={processId} params={boundParams} trPin={trPin} onOpenTr={onOpenTr} onOpenStage={onOpenStage} onChanged={() => { void utils.procurementProcess.editalTemplatePreflight.invalidate(); void utils.procurementProcess.editalTemplateResolution.invalidate(); }} />
          {/* LICIGOV-FAST PR-2 — dotação/fonte: pendência informativa (não bloqueia a geração) com registro único do processo. */}
          <BudgetPendingNotice processId={processId} documentLabel="Edital" variant="drafting" />
          <EditalPreflightCard preflight={preflight} loading={preflightQuery.isFetching} hasTrPin={baseReady} definitionKind={definitionKind} onRecheck={() => { void preflightQuery.refetch(); }} />
        </fieldset>
      )}
    </>
  );

  if (!processId) return <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6"><h1 className="text-xl font-semibold text-foreground">Edital</h1>{setup}</div>;
  return (
    <DocumentWorkbench
      kind="edital" processId={processId} title="Edital" basis={docLabel("A partir do TR e do que o processo já tem; a emissão oficial exige o TR emitido e a revisão de uma pessoa.")}
      status={draft ? DRAFT_STATUS_LABEL[draft.status] ?? draft.status : null} draftHash={draft?.contentHash ?? null} update={update}
      onOpenStage={onOpenStage as ((s: WorkbenchStage) => void) | undefined} onOpenDetails={openPreparation}
      alerts={<>{!roleLoading && !canRecordScope && <ReadOnlyNotice />}{actionAlerts}</>}
      // C.4B.3B — edição humana governada do rascunho persistido.
      minuta={draft && <DraftEditor processId={processId} kind="edital" content={draft.content} contentHash={draft.contentHash} onDirtyChange={setEditorDirty} />}
    >
      <div className="space-y-3" onClickCapture={openForAnchor}>
        {draft && (
          <div className="space-y-3">
            {/* P0 — origem da minuta. Minuta desatualizada nunca é apresentada como correspondente às fontes atuais. */}
            <p className="text-xs text-muted-foreground" data-testid="edital-origin">
              {outdated ? "Minuta gerada com base em dados anteriores do processo." : "Minuta gerada com base nos documentos do processo."}
              {sourceState.data && sourceState.data.usedSources.length > 0 && <> Fontes reaproveitadas: {sourceState.data.usedSources.map(labelSource).join(", ")}.</>}
              {/* Minuta institucional: critério/regime vêm da Configuração do certame (outra autoridade) — a lista legada não se aplica. */}
              {sourceState.data && sourceState.data.state !== "template_governed" && sourceState.data.missing.length > 0 && <> Pendências para revisar: {sourceState.data.missing.map(labelSource).join(", ")}.</>}
              {" "}Última alteração em {new Date(draft.updatedAt).toLocaleString("pt-BR")}{composed ? ", composta pelo modelo institucional" : ""}.
            </p>
            {/* P0 — explicabilidade mínima: estado de fundamentação (RAG governado). */}
            <GroundingNotice grounding={draft.grounding ?? null} content={draft.content} />
            <PublicationPendingNotice pending={publicationPendingView} variant="drafting" />
            <DemonstrativePriceNotice notice={reviewable.data?.draft?.priceNotice} />
            <DraftReviewNotice />
            <EditalSuggestionList set={keptExecution !== null && assisted.set?.assistedDraftId === keptExecution ? assisted.set : null} />
          </div>
        )}
        {!draft && <p className="text-base font-semibold text-foreground" data-testid="minuta-absent">A minuta ainda não foi elaborada.</p>}
        {draft ? (
          <Disclosure id="edital-base" open={setupOpen ?? false} onToggle={setSetupOpen} title="Base do Edital e elaboração"
            hint={`${describeParams(effective)}. ${docLabel("TR de base")}, modelo aplicado e minuta assistida.`}>
            {setup}
          </Disclosure>
        ) : <div className="rounded-xl border border-border bg-card p-5">{setup}</div>}
        {/* Complementos: dados reaproveitados, decisões do certame e verificação das fontes. Não são condição para a primeira minuta. */}
        {bound && (
          <Disclosure id="edital-preparacao" open={prepOpen ?? !draft} onToggle={setPrepOpen} title="Decisões e dados do certame"
            hint="Padrões do Perfil a confirmar, critério de julgamento, datas da sessão e verificação das fontes.">
            {preparation}
          </Disclosure>
        )}
        {draft && (
          <Disclosure id="edital-conferencias" open={checksOpen} onToggle={setChecksOpen} title="Conferências do modelo e trechos a resolver" hint="O que ainda precisa de redação, aceite ou reconhecimento antes da emissão.">
            <EditalTemplateReviewPanel processId={processId} contentKey={draft.contentHash} editorDirty={editorDirty} canAccept={canRecordScope} />
          </Disclosure>
        )}
      </div>

      <RegenerationConfirmDialog
        open={confirmOpen} onOpenChange={setConfirmOpen} documentLabel="Edital"
        humanEdit={draft?.humanEdit ?? null} currentLength={draft?.content.length}
        parameterChange={persisted && paramsChanged ? { current: describeParams(persisted, persisted), proposed: describeParams(effective, effectiveText) } : null}
        pending={generateNotice.isPending} onConfirm={() => (bound ? handleGenerate(true, pendingRequest.current.execution, pendingRequest.current.okText, pendingRequest.current.pin) : handleGenerate(true))}
      />

      {draft && <div className="mt-6"><PublicationPendingNotice pending={publicationPendingView} variant="finalizing" /></div>}
      {draft && <BudgetPendingNotice processId={processId} documentLabel="Edital" variant="finalizing" />}
      {/* C.4B.1/C.4B.2 — autoridade oficial: revisão pré-emissão do conteúdo exato + emissão governada. */}
      <OfficialPromotionSection processId={processId} kind="edital" reviewSnapshot={reviewable.data?.draft ?? null} hasUnsavedEdits={editorDirty} templateReviewBlockers={templateReviewBlockers} />
    </DocumentWorkbench>
  );
}
