/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — estado da MINUTA da Instrução da Contratação Direta na jornada do workspace da Direta.
 *
 * Somente LEITURA e composição pelo motor documental compartilhado — nenhum motor, resolvedor ou exportador próprio:
 *  - modelo: a MESMA resolução da composição (`resolveBoundTemplateForSubject`: vínculo vigente, natureza governada, revisão fixada);
 *  - referências oficiais: a MESMA regra de citação da geração (`officialReferenceNeeds`) + a versão oficial VIGENTE de cada tipo no
 *    workspace (o pin continua sendo escolha humana; o servidor nunca escolhe "o último" na composição);
 *  - pendências: `preflightTemplatedDocument` (mesma revisão/fontes/composer da geração, sem escrita) quando os pins obrigatórios foram
 *    escolhidos;
 *  - minuta: rascunho canônico `instrucao_direta` do workspace + revisão (`inspectTemplateReview`: marcadores, M1, revalidação).
 * Não grava, não chama IA, não altera etapa, não emite. Tenant-scoped (workspace de outro órgão ⇒ NOT_FOUND pelo chamador).
 */
import type { AppliedDraftFact } from "../domain/institutionalTemplates/composer";
import { TRPCError } from "@trpc/server";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { getGeneratedDocumentByKind } from "../db/procurement";
import { draftContentHash } from "../domain/generatedDocument";
import type { DocRefKind2 } from "../domain/institutionalTemplates/ast2";
import { getDirectInstructionState } from "./directInstructionGuard";
import { officialContentHash } from "./institutionalTemplates/adapters/canonicalAdapter";
import { getTemplateCompositionPorts, templateCompositionPortsConfigured } from "./institutionalTemplates/portsRegistry";
import type { RequestedOfficialPin } from "./institutionalTemplates/ports";
import {
  TEMPLATE_REVIEW_NOTICE, inspectTemplateReview, officialReferenceNeeds, preflightTemplatedDocument, resolveBoundTemplateForSubject,
} from "./institutionalTemplates/templateCompositionService";
import { serviceLogger } from "./observabilityService";
import { computeGovernedCapture } from "./institutionalTemplates/governedBlockingFields";
import { getDirectInstructionFacts, type RegisteredFactsView } from "./registeredFactsService";
import type { VariableCatalog2 } from "../domain/institutionalTemplates/variableCatalog2";

const log = serviceLogger("DirectInstructionCompositionService");

export const DIRECT_INSTRUCTION_KIND = "contr_direta" as const;
export const DIRECT_INSTRUCTION_TYPE = "instrucao_direta" as const;
const DOMAIN = "contratacao_direta";
/** Tipo oficial do Document Engine citado por cada `docRef` que a instrução pode referenciar. */
const OFFICIAL_TYPE: Partial<Record<DocRefKind2, string>> = {
  TR: "tr", ETP: "etp", DFD: "dfd", PESQUISA: "pesquisa_precos", PROJETO_BASICO: "projeto_basico",
};

export type DirectInstructionModelView =
  | { readonly status: "BOUND"; readonly identityId: string; readonly displayName: string; readonly revisionId: string; readonly revision: number; readonly semanticHash: string; readonly revisionStatus: string }
  | { readonly status: "UNAVAILABLE"; readonly reason: string };

export interface DirectInstructionReferenceView {
  readonly kind: DocRefKind2;
  readonly required: boolean;
  /** Versão oficial VIGENTE do tipo no workspace (única aceita pelo pin), ou null se ainda não emitida. */
  readonly current: { readonly documentId: string; readonly version: number; readonly contentHash: string; readonly title: string } | null;
}

/**
 * Dado textual OBRIGATÓRIO ainda não registrado — impede compor (STRICT/sem ampliação) ou fica como lacuna da minuta e é exigido na emissão —,
 * registrável pela rota governada existente.
 */
export interface DirectInstructionBlockingField {
  readonly name: string; readonly source: string; readonly path: string; readonly label: string; readonly type: string;
}

export interface DirectInstructionCompositionView {
  readonly model: DirectInstructionModelView;
  /** Registro governado do processo (CAS) e catálogo da revisão vinculada — para registrar `blockingFields` sem redigitar nada. */
  readonly governed: {
    readonly catalogVersion: string; readonly processRecordRevision: number | null; readonly blockingFields: readonly DirectInstructionBlockingField[];
    /**
     * Valores JÁ registrados, por fonte bloqueante, dos caminhos que a gravação da seção substitui (declarados pelo catálogo, fora de
     * projeção canônica/derivados). A tela os reenvia junto com o dado novo: registrar um campo nunca apaga os demais da seção.
     */
    readonly currentBySource: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  } | null;
  /** Dados já registrados no processo (enquadramento, contratado, proposta, preço) que o modelo pede: sugestões com origem, nunca gravadas aqui. */
  readonly registeredFacts: RegisteredFactsView | null;
  readonly references: readonly DirectInstructionReferenceView[];
  readonly preflight:
    | {
      readonly status: "READY_FOR_COMPOSITION"; readonly missingValues: readonly string[]; readonly pendingDecisions: readonly string[]; readonly missingTableCells: readonly string[]; readonly draftFacts?: readonly AppliedDraftFact[];
      /** Documentos citáveis sem versão oficial escolhida: a minuta os traz como lacuna explícita (nenhuma versão presumida). */
      readonly pendingReferences: readonly DocRefKind2[];
    }
    | { readonly status: "BLOCKED"; readonly issues: ReadonlyArray<{ readonly code: string; readonly message: string }> }
    | null;
  readonly draft: {
    readonly id: string; readonly title: string; readonly content: string; readonly contentHash: string; readonly status: string; readonly updatedAt: string | null;
    readonly composedByTemplate: boolean; readonly generationManifestId: string | null; readonly templateRevisionId: string | null;
  } | null;
  readonly review: {
    readonly status: string; readonly issues: ReadonlyArray<{ readonly code: string; readonly message: string }>;
    readonly unresolvedMarkers: { readonly count: number; readonly samples: readonly string[] };
  } | null;
  readonly instruction: Awaited<ReturnType<typeof getDirectInstructionState>>;
  readonly reviewNotice: string;
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function getDirectInstructionComposition(p: {
  readonly organizationId: number; readonly workspaceId: string; readonly actorUserId: number; readonly correlationId: string;
  readonly officialPins?: Partial<Record<DocRefKind2, RequestedOfficialPin>>;
}): Promise<DirectInstructionCompositionView> {
  const instruction = await getDirectInstructionState(p.organizationId, p.workspaceId);
  if (!instruction) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });

  const draftRow = await getGeneratedDocumentByKind(p.workspaceId, p.organizationId, DIRECT_INSTRUCTION_TYPE);
  const draft = draftRow && draftRow.content.trim() ? draftRow : null;

  if (!templateCompositionPortsConfigured()) {
    return {
      model: { status: "UNAVAILABLE", reason: "Modelos institucionais indisponíveis neste ambiente." }, governed: null, registeredFacts: null, references: [], preflight: null,
      draft: draft ? viewOfDraft(draft, null) : null, review: null, instruction, reviewNotice: TEMPLATE_REVIEW_NOTICE,
    };
  }
  const ports = getTemplateCompositionPorts();

  // 1. Modelo vinculado à revisão EXATA (mesma resolução da composição). Falha vira motivo legível, nunca erro da tela.
  let model: DirectInstructionModelView;
  let references: DirectInstructionReferenceView[] = [];
  let catalog: VariableCatalog2 | null = null;
  try {
    const bound = await resolveBoundTemplateForSubject(ports, p.organizationId, p.workspaceId, DIRECT_INSTRUCTION_KIND);
    model = {
      status: "BOUND", identityId: bound.identity.id, displayName: bound.identity.displayName ?? bound.identity.slug,
      revisionId: bound.revision.id, revision: bound.revision.revision, semanticHash: bound.revision.semanticHash, revisionStatus: bound.revision.status,
    };
    catalog = "vars" in bound.catalog ? bound.catalog as VariableCatalog2 : null;
    references = await Promise.all(officialReferenceNeeds(bound).map(async ({ kind, required }) => {
      const type = OFFICIAL_TYPE[kind];
      const doc = type ? await getLatestEmittedByOrigin(p.organizationId, DOMAIN, p.workspaceId, type) : null;
      return {
        kind, required,
        current: doc ? { documentId: doc.id, version: doc.version, contentHash: officialContentHash(doc.content), title: doc.title } : null,
      };
    }));
  } catch (e) {
    model = { status: "UNAVAILABLE", reason: reasonOf(e) };
  }

  // 2. Pendências da composição (sem escrita). DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01: a minuta progressiva NÃO exige os documentos
  // citados — o que não foi emitido/selecionado vira lacuna explícita no texto (`pendingReferences`); só os pins informados são validados.
  let preflight: DirectInstructionCompositionView["preflight"] = null;
  let preflightIssuePaths: string[] | null = null;
  const pins = p.officialPins ?? {};
  const pendingReferences = references.filter((r) => !pins[r.kind]).map((r) => r.kind);
  if (model.status === "BOUND") {
    try {
      const r = await preflightTemplatedDocument({
        organizationId: p.organizationId, subjectId: p.workspaceId, documentKind: DIRECT_INSTRUCTION_KIND, documentType: DIRECT_INSTRUCTION_TYPE,
        scope: {}, title: "Instrução da Contratação Direta (pré-verificação)", actorUserId: p.actorUserId, correlationId: p.correlationId,
        officialPins: pins, subjectKind: "direta",
      }, ports);
      preflight = r.status === "READY_FOR_COMPOSITION"
        ? { status: "READY_FOR_COMPOSITION", missingValues: r.draftGaps?.missingValues ?? [], pendingDecisions: r.draftGaps?.pendingDecisions ?? [], missingTableCells: r.draftGaps?.missingTableCells ?? [], pendingReferences, ...(r.draftFacts ? { draftFacts: r.draftFacts } : {}) }
        : { status: "BLOCKED", issues: r.issues.map((i) => ({ code: i.code, message: i.message })) };
      if (r.status === "BLOCKED") {
        preflightIssuePaths = [
          ...r.issues.filter((i) => i.code === "MISSING_REQUIRED" && i.path).map((i) => i.path!),
          ...r.issues.filter((i) => i.code === "CHOICE_NOT_EXACTLY_ONE").flatMap((i) => (i.variables ?? []).map((v) => `vars.${v}`)),
        ];
      }
    } catch (e) {
      preflight = { status: "BLOCKED", issues: [{ code: "PREFLIGHT_UNAVAILABLE", message: reasonOf(e) }] };
    }
  }

  // 2b. Dados obrigatórios que BLOQUEIAM a composição (MISSING_REQUIRED de variável textual de fonte governada do processo). Documentos
  // oficiais (document_ref) nunca entram aqui: são escolhidos por pin. Nada é preenchido pelo servidor.
  // DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 (auditoria P1) — também os dados que a minuta progressiva deixa como LACUNA (ex.: número do
  // DFD): não impedem elaborar, mas a emissão (STRICT) os exige — a tela oferece o registro governado deles (helper compartilhado).
  const pendingPaths = preflight?.status === "BLOCKED" ? (preflightIssuePaths ?? [])
    : preflight?.status === "READY_FOR_COMPOSITION" ? [...preflight.missingValues, ...preflight.pendingDecisions, ...preflight.missingTableCells.map((c) => c.replace(/\.[^.]+$/, "")), ...(preflight.draftFacts ?? []).map((f) => f.variable)].map((n) => `vars.${n}`) : [];
  const governed: DirectInstructionCompositionView["governed"] = catalog
    ? await computeGovernedCapture({ organizationId: p.organizationId, processId: p.workspaceId, catalog, pendingPaths })
    : null;

  const registeredFacts = catalog ? await getDirectInstructionFacts({ organizationId: p.organizationId, workspaceId: p.workspaceId, catalog }) : null;

  // 3. Minuta vigente + revisão (leitura nunca falha pela revalidação: vira pendência visível).
  let review: DirectInstructionCompositionView["review"] = null;
  let state: Awaited<ReturnType<typeof inspectTemplateReview>> | null = null;
  if (draft) {
    try {
      state = await inspectTemplateReview(ports, { organizationId: p.organizationId, processId: p.workspaceId, draftId: draft.id, content: draft.content });
      review = {
        status: state.composedByTemplate ? state.revalidation.status : "NOT_COMPOSED_BY_TEMPLATE",
        issues: state.revalidation.issues.map((i) => ({ code: i.code, message: i.message })),
        unresolvedMarkers: { count: state.unresolvedMarkers.count, samples: state.unresolvedMarkers.samples },
      };
    } catch (e) {
      log.warn("direct_instruction_review_unavailable", { organizationId: p.organizationId, workspaceId: p.workspaceId, correlationId: p.correlationId, error: reasonOf(e) });
      review = { status: "BLOCKED", issues: [{ code: "REVIEW_UNAVAILABLE", message: reasonOf(e) }], unresolvedMarkers: { count: 0, samples: [] } };
    }
  }

  return { model, governed, registeredFacts, references, preflight, draft: draft ? viewOfDraft(draft, state) : null, review, instruction, reviewNotice: TEMPLATE_REVIEW_NOTICE };
}

function viewOfDraft(
  d: { id: string; title: string; content: string; status: string; updatedAt?: unknown },
  state: { composedByTemplate: boolean; generationManifestId?: string; templateRevisionId?: string } | null,
): NonNullable<DirectInstructionCompositionView["draft"]> {
  return {
    id: d.id, title: d.title, content: d.content, contentHash: draftContentHash(d.content), status: d.status,
    updatedAt: d.updatedAt ? String(d.updatedAt) : null, composedByTemplate: !!state?.composedByTemplate,
    generationManifestId: state?.generationManifestId ?? null, templateRevisionId: state?.templateRevisionId ?? null,
  };
}
