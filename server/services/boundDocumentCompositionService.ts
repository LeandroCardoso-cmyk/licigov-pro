/**
 * HOM-MODEL-JOURNEY-01 (HOM-INTEGRATED-FAST-02-REMEDIATION, P1-C) — estado da minuta por MODELO INSTITUCIONAL VINCULADO nas jornadas de
 * DFD, ETP, TR, Relatório de Pesquisa de Preços (Licitação ou Direta) e Contrato (por natureza declarada no processo de origem).
 *
 * Somente LEITURA e pelo motor documental compartilhado — nenhum motor, resolvedor, binding ou exportador próprio:
 *  - modelo: a MESMA resolução da composição (`resolveBoundTemplateForSubject`: vínculo vigente, escopo exato, natureza governada,
 *    revisão PUBLICADA fixada). Sem vínculo, vínculo ambíguo, natureza não registrada ou módulo desativado ⇒ condição explícita
 *    (`UNAVAILABLE` + motivo) e a jornada existente continua disponível, identificada como tal — nunca troca silenciosa de modelo,
 *    nunca "a última revisão", nunca escopo vazio como curinga;
 *  - referências oficiais: a MESMA regra de citação da geração (`officialReferenceNeeds`) + a versão oficial VIGENTE de cada tipo no
 *    sujeito (o pin continua sendo escolha humana);
 *  - pendências: `preflightTemplatedDocument` (mesma revisão/fontes/composer da geração, sem escrita);
 *  - minuta vigente + revisão (`inspectTemplateReview`: marcadores, M1, revalidação).
 * Não grava, não chama IA, não altera etapa, não emite. A composição em si é a rota comum `institutionalTemplates.compose.generate`
 * (M1, idempotência, CAS de recomposição, confirmação ao substituir edição humana). Tenant-scoped: sujeito alheio ⇒ NOT_FOUND.
 */
import { describeAssistedDraft, type AssistedDraftView } from "./authoring/assistedDraftService";
import { hasProposableFields } from "./authoring/proposalContext";
import type { AppliedDraftFact } from "../domain/institutionalTemplates/composer";
import { TRPCError } from "@trpc/server";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { getGeneratedDocumentByKind } from "../db/procurement";
import { getContractingSubjectView } from "../db/contractingSubject";
import { getContractWorkspace } from "../db/contractWorkspace";
import { draftContentHash } from "../domain/generatedDocument";
import type { DocRefKind2 } from "../domain/institutionalTemplates/ast2";
import type { TemplateDocumentKind } from "../domain/institutionalTemplates/types";
import type { ContractingSubjectKind } from "../domain/contractingSubject";
import type { OfficialDocumentType } from "../domain/officialDocument";
import { officialContentHash } from "./institutionalTemplates/adapters/canonicalAdapter";
import { getTemplateCompositionPorts, templateCompositionPortsConfigured } from "./institutionalTemplates/portsRegistry";
import type { RequestedOfficialPin, TemplatePorts } from "./institutionalTemplates/ports";
import {
  TEMPLATE_REVIEW_NOTICE, businessDomainFor, inspectTemplateReview, officialReferenceNeeds, preflightTemplatedDocument, resolveBoundTemplateForSubject,
} from "./institutionalTemplates/templateCompositionService";
import { computeGovernedCapture, computeTextDivergences, PB_PARAMS_PLACE, type GovernedCaptureView } from "./institutionalTemplates/governedBlockingFields";
import { getDemandQuantityView, type DemandQuantityView } from "./institutionalTemplates/demandQuantityService";
import type { VariableCatalog2 } from "../domain/institutionalTemplates/variableCatalog2";
import { composedDraftState } from "./contractComposedTermService";
import { extinctionTermEligibility } from "../domain/contractWorkspace";
import { getDraftById } from "../db/draftRevisions";
import { PIECES_TABLE_VARIABLE, outdatedPieceReferences, relationMatchesPieces } from "../domain/technicalPieces";
import { listTechnicalPieces } from "./technicalPieceService";
import { readGovernedRecord } from "./institutionalTemplates/governedFieldsStore";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("BoundDocumentCompositionService");

/** Tipos preparatórios desta jornada (mesmos `TemplateDocumentKind` e tipo oficial). */
export const BOUND_PREPARATORY_KINDS = ["dfd", "etp", "tr", "projeto_basico", "pesquisa_precos"] as const;
export type BoundPreparatoryKind = (typeof BOUND_PREPARATORY_KINDS)[number];

/** Tipo oficial do Document Engine citado por cada `docRef`. */
const OFFICIAL_TYPE: Partial<Record<DocRefKind2, OfficialDocumentType>> = {
  TR: "tr", ETP: "etp", DFD: "dfd", PESQUISA: "pesquisa_precos", PROJETO_BASICO: "projeto_basico",
};

export type BoundModelView =
  | { readonly status: "BOUND"; readonly identityId: string; readonly displayName: string; readonly revisionId: string; readonly revision: number; readonly semanticHash: string; readonly revisionStatus: string }
  | { readonly status: "UNAVAILABLE"; readonly code: string; readonly reason: string };

export interface BoundReferenceView {
  readonly kind: DocRefKind2;
  readonly required: boolean;
  readonly current: { readonly documentId: string; readonly version: number; readonly contentHash: string; readonly title: string } | null;
}

export type BoundPreflightView =
  | { readonly status: "READY_FOR_COMPOSITION"; readonly missingValues: readonly string[]; readonly pendingDecisions: readonly string[]; readonly missingTableCells: readonly string[]; readonly draftFacts?: readonly AppliedDraftFact[] }
  | { readonly status: "BLOCKED"; readonly issues: ReadonlyArray<{ readonly code: string; readonly message: string }> }
  | null;

export interface BoundDraftView {
  readonly id: string; readonly title: string; readonly content: string | null; readonly contentHash: string; readonly status: string | null;
  readonly updatedAt: string | null; readonly composedByTemplate: boolean; readonly generationManifestId: string | null; readonly templateRevisionId: string | null;
}

export interface BoundReviewView {
  readonly status: string; readonly issues: ReadonlyArray<{ readonly code: string; readonly message: string }>; readonly unresolvedMarkers: number;
}

export interface BoundDocumentCompositionView {
  readonly documentKind: BoundPreparatoryKind | "contrato" | "rescisao";
  readonly subjectKind: ContractingSubjectKind;
  /** Sujeito da composição (processo/workspace) — o Contrato compõe sobre o processo de origem, com o contrato pinado. */
  readonly processId: string;
  readonly model: BoundModelView;
  readonly references: readonly BoundReferenceView[];
  readonly preflight: BoundPreflightView;
  /** Dados obrigatórios do processo ainda não registrados + CAS do registro governado (só Licitação/Direta; contrato usa painel próprio). */
  readonly governed: GovernedCaptureView | null;
  /** ETP/TR — textos registrados que diferem do documento anterior (a pessoa decide; nada é trocado sozinho). */
  readonly textDivergences?: GovernedCaptureView | null;
  /** DFD-ITEMS-CONTEXT-REUSE-01 — quantidade do DFD × Itens da contratação (só DFD). */
  readonly itemsQuantity?: DemandQuantityView | null;
  readonly draft: BoundDraftView | null;
  readonly review: BoundReviewView | null;
  /** Composição oferecida? (`false` com `compositionBlockedReason` explica por quê; a jornada existente continua.) */
  readonly canCompose: boolean;
  readonly compositionBlockedReason: string | null;
  readonly reviewNotice: string;
  /** MINUTA ASSISTIDA — se há o que propor e a situação das propostas já presentes na minuta. */
  readonly assist?: AssistedDraftView | null;
  /** ADOPTION-FAST-01 — parecer pinado no M1 da minuta atual (termos do contrato); a recomposição repete os mesmos pins. */
  readonly legalOpinionId?: string | null;
  /**
   * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — quando `governed` se refere aos fatos da EXTINÇÃO de contrato de origem Direta, o destino da gravação é o
   * registro do próprio contrato (`governed.recordContractExtinctionFields`), nunca o da instrução (protegido).
   */
  readonly governedTarget?: { readonly kind: "contract_extinction" | "contract_minute"; readonly contractId: string } | null;
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Código estável do motivo (prefixo `CODIGO:` das recusas do motor), sem expor detalhes internos. */
const codeOf = (e: unknown): string => {
  const m = /^([A-Z][A-Z0-9_]{3,}):/.exec(reasonOf(e));
  return m?.[1] ?? (e instanceof TRPCError ? e.code : "MODEL_UNAVAILABLE");
};

/** Núcleo comum: modelo vinculado + referências citáveis + pré-verificação (sem escrita). */
async function inspectBound(ports: TemplatePorts, p: {
  organizationId: number; subjectId: string; documentKind: TemplateDocumentKind; documentType: OfficialDocumentType; subjectKind: ContractingSubjectKind;
  actorUserId: number; correlationId: string; officialPins?: Partial<Record<DocRefKind2, RequestedOfficialPin>>; subjects?: { contractId?: string }; title: string;
}): Promise<{ model: BoundModelView; references: BoundReferenceView[]; preflight: BoundPreflightView; pendingPaths: string[]; catalog: VariableCatalog2 | null }> {
  let model: BoundModelView;
  let references: BoundReferenceView[] = [];
  let catalog: VariableCatalog2 | null = null;
  let pendingPaths: string[] = [];
  try {
    const bound = await resolveBoundTemplateForSubject(ports, p.organizationId, p.subjectId, p.documentKind);
    model = {
      status: "BOUND", identityId: bound.identity.id, displayName: bound.identity.displayName ?? bound.identity.slug,
      revisionId: bound.revision.id, revision: bound.revision.revision, semanticHash: bound.revision.semanticHash, revisionStatus: bound.revision.status,
    };
    catalog = "vars" in bound.catalog ? bound.catalog as VariableCatalog2 : null;
    const domain = businessDomainFor(p.documentKind, p.subjectKind);
    references = await Promise.all(officialReferenceNeeds(bound).map(async ({ kind, required }) => {
      const type = OFFICIAL_TYPE[kind];
      const doc = type ? await getLatestEmittedByOrigin(p.organizationId, domain, p.subjectId, type) : null;
      return { kind, required, current: doc ? { documentId: doc.id, version: doc.version, contentHash: officialContentHash(doc.content), title: doc.title } : null };
    }));
  } catch (e) {
    if (e instanceof TRPCError && e.code === "INTERNAL_SERVER_ERROR") throw e;
    // Só recusas GOVERNADAS do motor (TRPCError ou mensagem com código estável) chegam à tela; falha interna (ex.: banco) fica no log.
    if (!(e instanceof TRPCError) && !/^[A-Z][A-Z0-9_]{3,}:/.test(reasonOf(e))) {
      log.error("bound_template_resolution_failed", { organizationId: p.organizationId, subjectId: p.subjectId, kind: p.documentKind, correlationId: p.correlationId, error: reasonOf(e) });
      return { model: { status: "UNAVAILABLE", code: "MODEL_RESOLUTION_FAILED", reason: "Modelo institucional indisponível no momento (falha registrada para o suporte)." }, references: [], preflight: null, pendingPaths: [], catalog: null };
    }
    return { model: { status: "UNAVAILABLE", code: codeOf(e), reason: reasonOf(e) }, references: [], preflight: null, pendingPaths: [], catalog: null };
  }
  let preflight: BoundPreflightView = null;
  try {
    const r = await preflightTemplatedDocument({
      organizationId: p.organizationId, subjectId: p.subjectId, documentKind: p.documentKind, documentType: p.documentType, scope: {},
      title: p.title, actorUserId: p.actorUserId, correlationId: p.correlationId, officialPins: p.officialPins ?? {}, subjectKind: p.subjectKind,
      ...(p.subjects ? { subjects: p.subjects } : {}),
    }, ports);
    preflight = r.status === "READY_FOR_COMPOSITION"
      ? { status: "READY_FOR_COMPOSITION", missingValues: r.draftGaps?.missingValues ?? [], pendingDecisions: r.draftGaps?.pendingDecisions ?? [], missingTableCells: r.draftGaps?.missingTableCells ?? [], ...(r.draftFacts ? { draftFacts: r.draftFacts } : {}) }
      : { status: "BLOCKED", issues: r.issues.map((i) => ({ code: i.code, message: i.message })) };
    // Dados obrigatórios do processo que faltam (bloqueio MISSING_REQUIRED ou lacuna da minuta): a tela oferece a entrada governada.
    pendingPaths = r.status === "READY_FOR_COMPOSITION"
      ? [...(r.draftGaps?.missingValues ?? []), ...(r.draftGaps?.pendingDecisions ?? []), ...(r.draftGaps?.missingTableCells ?? []).map(tableOfCell), ...(r.draftFacts ?? []).map((f) => f.variable)].map((n) => `vars.${n}`)
      : [
        ...r.issues.filter((i) => i.code === "MISSING_REQUIRED" && i.path).map((i) => i.path!),
        // Grupo excludente sem decisão registrada (ex.: contratações vinculadas do ETP): a decisão é capturada, nunca presumida.
        ...r.issues.filter((i) => i.code === "CHOICE_NOT_EXACTLY_ONE").flatMap((i) => (i.variables ?? []).map((v) => `vars.${v}`)),
      ];
  } catch (e) {
    preflight = { status: "BLOCKED", issues: [{ code: "PREFLIGHT_UNAVAILABLE", message: reasonOf(e) }] };
  }
  return { model, references, preflight, pendingPaths, catalog };
}

/** Campos do processo já gravados, entre eles o quadro de peças (ilegível ⇒ tratado como ausente; a captura recusa a gravação nesse caso). */
async function registeredProcessFields(organizationId: number, processId: string, catalog: VariableCatalog2): Promise<Readonly<Record<string, unknown>>> {
  const record = await readGovernedRecord(organizationId, "PROCESS", processId, catalog).catch(() => null);
  return (record?.raw.sections as Record<string, Record<string, unknown>> | undefined)?.PROCESS ?? {};
}

const UNAVAILABLE_ENV = { status: "UNAVAILABLE", code: "TEMPLATES_UNAVAILABLE", reason: "Modelos institucionais indisponíveis neste ambiente." } as const satisfies BoundModelView;

/** DFD / ETP / TR / Relatório de Pesquisa de Preços — Licitação ou Contratação Direta; Projeto Básico — Licitação. */
export async function getBoundDocumentComposition(p: {
  readonly organizationId: number; readonly processId: string; readonly documentKind: BoundPreparatoryKind;
  readonly actorUserId: number; readonly correlationId: string; readonly officialPins?: Partial<Record<DocRefKind2, RequestedOfficialPin>>;
}): Promise<BoundDocumentCompositionView> {
  const subject = await getContractingSubjectView(p.organizationId, p.processId);
  if (!subject) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  const row = await getGeneratedDocumentByKind(p.processId, p.organizationId, p.documentKind);
  const draftRow = row && row.content.trim() ? row : null;
  const base = { documentKind: p.documentKind, subjectKind: subject.kind, processId: p.processId, reviewNotice: TEMPLATE_REVIEW_NOTICE } as const;
  const plainDraft = (state: { composedByTemplate: boolean; generationManifestId?: string; templateRevisionId?: string } | null): BoundDraftView | null => draftRow ? {
    id: draftRow.id, title: draftRow.title, content: draftRow.content, contentHash: draftContentHash(draftRow.content), status: draftRow.status,
    updatedAt: draftRow.updatedAt ? String(draftRow.updatedAt) : null, composedByTemplate: !!state?.composedByTemplate,
    generationManifestId: state?.generationManifestId ?? null, templateRevisionId: state?.templateRevisionId ?? null,
  } : null;

  if (!templateCompositionPortsConfigured()) {
    return { ...base, model: UNAVAILABLE_ENV, references: [], preflight: null, governed: null, draft: plainDraft(null), review: null, canCompose: false, compositionBlockedReason: UNAVAILABLE_ENV.reason };
  }
  const ports = getTemplateCompositionPorts();
  const { model, references, preflight, pendingPaths, catalog } = await inspectBound(ports, {
    organizationId: p.organizationId, subjectId: p.processId, documentKind: p.documentKind, documentType: p.documentKind, subjectKind: subject.kind,
    actorUserId: p.actorUserId, correlationId: p.correlationId, officialPins: p.officialPins, title: `${p.documentKind.toUpperCase()} (pré-verificação)`,
  });

  let review: BoundReviewView | null = null;
  let state: Awaited<ReturnType<typeof inspectTemplateReview>> | null = null;
  if (draftRow) {
    try {
      state = await inspectTemplateReview(ports, { organizationId: p.organizationId, processId: p.processId, draftId: draftRow.id, content: draftRow.content });
      review = {
        status: state.composedByTemplate ? state.revalidation.status : "NOT_COMPOSED_BY_TEMPLATE",
        issues: state.revalidation.issues.map((i) => ({ code: i.code, message: i.message })), unresolvedMarkers: state.unresolvedMarkers.count,
      };
    } catch (e) {
      log.warn("bound_document_review_unavailable", { organizationId: p.organizationId, processId: p.processId, kind: p.documentKind, correlationId: p.correlationId, error: reasonOf(e) });
      review = { status: "BLOCKED", issues: [{ code: "REVIEW_UNAVAILABLE", message: reasonOf(e) }], unresolvedMarkers: 0 };
    }
  }
  const blocked = model.status === "UNAVAILABLE" ? model.reason
    : preflight?.status !== "READY_FOR_COMPOSITION" ? "Pendências impedem a composição: veja os itens indicados."
    : null;
  // PB-DOC-JOURNEY-01 — peças técnicas registradas × relação gravada no processo: divergência reabre o quadro, com as peças vigentes como sugestão.
  // Com versão oficial emitida a minuta não é recomposta: trocar a relação depende do ciclo de nova versão oficial, ainda sem política institucional; reabrir o quadro só levaria a um beco sem saída.
  const technicalPieces = p.documentKind === "projeto_basico" && subject.kind === "licitacao" && catalog ? await listTechnicalPieces(p.organizationId, p.processId) : undefined;
  const comparePieces = !!technicalPieces?.length && !(await getLatestEmittedByOrigin(p.organizationId, businessDomainFor("projeto_basico", undefined), p.processId, "projeto_basico"));
  const registered = comparePieces ? await registeredProcessFields(p.organizationId, p.processId, catalog!) : {};
  const outdated = comparePieces ? [...(relationMatchesPieces(registered[PIECES_TABLE_VARIABLE], technicalPieces!) ? [] : [PIECES_TABLE_VARIABLE]), ...outdatedPieceReferences(registered, technicalPieces!)] : [];
  const capturePaths = [...new Set([...pendingPaths, ...outdated.map((name) => `vars.${name}`)])];
  const governed = catalog && capturePaths.length
    ? await computeGovernedCapture({
      organizationId: p.organizationId, processId: p.processId, catalog, pendingPaths: capturePaths, guideElsewhere: subject.kind === "licitacao",
      ...(technicalPieces ? { technicalPieces } : {}), ...(p.documentKind === "projeto_basico" ? { paramsPlace: PB_PARAMS_PLACE } : {}),
    }) : null;
  const textDivergences = subject.kind === "licitacao" && catalog && draftRow?.status !== "aprovado" && (p.documentKind === "etp" || p.documentKind === "tr")
    ? await computeTextDivergences({ organizationId: p.organizationId, processId: p.processId, catalog }) : null;
  const itemsQuantity = p.documentKind === "dfd" && catalog
    ? await getDemandQuantityView({ organizationId: p.organizationId, processId: p.processId, catalog, composed: state?.composedByTemplate && draftRow
      ? { content: draftRow.content, sourceChanged: state.revalidation.issues.some((i) => i.code === "SOURCE_CHANGED") } : null }) : null;
  const view: BoundDocumentCompositionView = { ...base, model, references, preflight, governed, textDivergences, itemsQuantity, draft: plainDraft(state), review, canCompose: blocked === null, compositionBlockedReason: blocked };
  // Na Contratação Direta as propostas continuam restritas ao DFD.
  const offered = blocked === null && draftRow?.status !== "aprovado" && (subject.kind === "licitacao" || p.documentKind === "dfd");
  const assist = await describeAssistedDraft(ports, {
    organizationId: p.organizationId, processId: p.processId, documentKind: p.documentKind, aiNarratives: state?.composedByTemplate ? state.aiNarratives : [],
    // Projeto Básico: conteúdo de engenharia nunca é proposto pela IA.
    available: offered && p.documentKind !== "projeto_basico" && hasProposableFields(view, p.documentKind),
  });
  return { ...view, assist };
}

/** `<variável>.<coluna>` (célula obrigatória ausente de um quadro) → `<variável>`: a captura reabre o quadro inteiro. */
const tableOfCell = (cell: string): string => cell.replace(/\.[^.]+$/, "");

/** Situação do contrato em que a jornada OFERECE a minuta contratual pelo modelo (contrato ainda em minuta). A rota comum não muda. */
export const CONTRACT_COMPOSABLE_STATUS = "minuta" as const;

/**
 * Contrato — modelo por NATUREZA declarada no processo de origem (bens, serviços, obras/engenharia), com o contrato pinado como sujeito.
 * Contrato avulso (sem processo de origem) ou da Contratação Direta: sem base para a natureza governada/âncora da composição ⇒ condição
 * explícita; a geração existente continua (legado preservado). Nunca infere natureza a partir do objeto.
 */
export async function getContractBoundComposition(p: {
  readonly organizationId: number; readonly contractId: string; readonly actorUserId: number; readonly correlationId: string;
  /** ADOPTION-FAST-01 — `rescisao` = termo de extinção composto pelo MESMO caminho (elegibilidade própria; o ATO continua em `extinguishContract`). */
  readonly kind?: "contrato" | "rescisao";
}): Promise<BoundDocumentCompositionView> {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const kind = p.kind ?? "contrato";
  // DIRECT-CONTRACT-EXTINCTION-DELTA-01 — o termo de extinção de contrato originado de Contratação Direta (ratificada) compõe pelo MESMO motor, com o
  // workspace da Direta como processo de origem do contrato e a própria extinção como registro dos fatos; a minuta contratual segue ancorada na licitação.
  const directExtinction = kind === "rescisao" && ws.originType === "contratacao_direta" && !!ws.originProcess;
  // DIRECT-CONTRACT-MODEL-ADOPTION-01 — a minuta contratual (`contrato`, modelo por natureza) do contrato derivado da Direta compõe pelo MESMO motor, sobre o
  // workspace da Direta como processo de origem; os fatos pós-ratificação do contrato têm registro próprio (`<contrato>:contract`).
  const directMinute = kind === "contrato" && ws.originType === "contratacao_direta" && !!ws.originProcess;
  const directOrigin = directExtinction || directMinute;
  const subjectKind: ContractingSubjectKind = directOrigin ? "direta" : "licitacao";
  const base = { documentKind: kind, subjectKind, processId: ws.originProcess, reviewNotice: TEMPLATE_REVIEW_NOTICE };
  const unavailable = (code: string, reason: string): BoundDocumentCompositionView => ({
    ...base, model: { status: "UNAVAILABLE", code, reason }, references: [], preflight: null, governed: null, draft: null, review: null, canCompose: false, compositionBlockedReason: reason,
  });
  if (!directOrigin && (!ws.originProcess || ws.originType !== "processo_licitatorio")) {
    return unavailable("CONTRACT_WITHOUT_PROCUREMENT_ORIGIN", ws.originType === "contratacao_direta"
      ? "Contrato originado de Contratação Direta: este documento por modelo institucional é ancorado no Processo Licitatório; a geração atual continua disponível."
      : "Contrato avulso, sem processo de origem: o modelo por natureza depende da natureza do objeto registrada no processo de origem; a geração atual continua disponível.");
  }
  const subject = await getContractingSubjectView(p.organizationId, ws.originProcess);
  if (!subject || subject.kind !== subjectKind) return unavailable("CONTRACT_ORIGIN_NOT_FOUND", "Processo de origem do contrato não encontrado nesta organização.");
  if (!templateCompositionPortsConfigured()) return unavailable(UNAVAILABLE_ENV.code, UNAVAILABLE_ENV.reason);
  const ports = getTemplateCompositionPorts();
  const subjects = { contractId: ws.id };
  const { model, references, preflight, pendingPaths, catalog } = await inspectBound(ports, {
    organizationId: p.organizationId, subjectId: ws.originProcess, documentKind: kind === "rescisao" ? "extincao" : "contrato", documentType: kind, subjectKind,
    actorUserId: p.actorUserId, correlationId: p.correlationId, subjects,
    title: kind === "rescisao" ? `Termo de extinção — Contrato ${ws.contractNumber} (pré-verificação)` : `Contrato ${ws.contractNumber} (pré-verificação)`,
  });
  const { draft, review } = await composedDraftState(p.organizationId, ws.originProcess, `contract:${ws.id}`, kind);
  const content = draft ? (await getDraftById(p.organizationId, draft.id))?.content ?? null : null;
  const closedReason: string | null = kind === "rescisao"
    ? (extinctionTermEligibility(ws.status).eligible ? null : `Termo de extinção indisponível: ${extinctionTermEligibility(ws.status).reason ?? "o contrato não admite o termo de extinção na situação atual."}`)
    : (ws.status !== CONTRACT_COMPOSABLE_STATUS ? "O contrato já não está em minuta: a jornada oferece a minuta contratual pelo modelo somente enquanto o contrato é minuta (os instrumentos posteriores seguem pelos termos próprios)." : null);
  const blocked = closedReason ? closedReason
    : model.status === "UNAVAILABLE" ? model.reason
    : preflight?.status !== "READY_FOR_COMPOSITION" ? "Pendências impedem a composição: veja os itens indicados."
    : null;
  // Origem Direta: os fatos pendentes da extinção são oferecidos NO registro do contrato (a instrução ratificada nunca é destino de gravação).
  // Pendência da instrução (ex.: natureza do objeto) não é oferecida: continua explícita no pré-voo, sem preenchimento presumido.
  // Minuta fora de `minuta`: a captura não é oferecida (o servidor recusaria a gravação); a razão do bloqueio segue explícita em `compositionBlockedReason`.
  const governed = directOrigin && !(directMinute && closedReason) && catalog && pendingPaths.length
    ? await computeGovernedCapture({ organizationId: p.organizationId, processId: ws.originProcess, catalog, pendingPaths, ...(directExtinction ? { extinctionContractId: ws.id } : { minuteContractId: ws.id }) }) : null;
  return {
    ...base, model, references, preflight, governed,
    ...(directOrigin ? { governedTarget: { kind: directExtinction ? "contract_extinction" as const : "contract_minute" as const, contractId: ws.id } } : {}),
    draft: draft ? { id: draft.id, title: draft.title, content, contentHash: draft.contentHash, status: null, updatedAt: draft.updatedAt, composedByTemplate: !!draft.generationManifestId, generationManifestId: draft.generationManifestId, templateRevisionId: draft.templateRevisionId } : null,
    review: review ? { status: review.status, issues: review.issues, unresolvedMarkers: review.unresolvedMarkers } : null,
    legalOpinionId: draft?.legalOpinionId ?? null,
    canCompose: blocked === null, compositionBlockedReason: blocked,
  };
}

