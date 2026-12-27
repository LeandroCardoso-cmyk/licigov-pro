/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — o que falta em cada documento, para a proposta assistida. Só leitura, pelas MESMAS peças da tela e da
 * composição: DFD, ETP, TR e Pesquisa pela minuta por modelo vinculado; Edital pela resolução e pelo preflight do próprio Edital.
 */
import { TRPCError } from "@trpc/server";
import { getGeneratedDocumentByKind } from "../../db/procurement";
import { proposalModeOf, type ProposalField } from "../../domain/dfdFieldProposalContract";
import { DOCUMENT_PROPOSAL_PROFILES, type DocumentProposalKind } from "../../domain/documentFieldProposals";
import { isCatalogV2, templateRequirementsAny } from "../../domain/institutionalTemplates/astVersions";
import { isSuggestible } from "../../domain/institutionalTemplates/assistedDraft";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import { slotPolicy } from "../../domain/institutionalTemplates/slotResolution";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { getBoundDocumentComposition, type BoundDocumentCompositionView } from "../boundDocumentCompositionService";
import type { EditalBoundaryParams } from "../../domain/institutionalTemplates/editalBridgeScope";
import { resolveEditalTemplate } from "../institutionalTemplates/editalBridgeService";
import { computeGovernedCapture, type GovernedCaptureView } from "../institutionalTemplates/governedBlockingFields";
import type { RequestedOfficialPin, RequestedPreliminaryPin } from "../institutionalTemplates/ports";
import { getTemplateCompositionPorts, templateCompositionPortsConfigured } from "../institutionalTemplates/portsRegistry";
import { preflightTemplatedDocument } from "../institutionalTemplates/templateCompositionService";

/** Escolhas da pessoa que definem o modelo do Edital; os demais documentos não precisam delas. */
export interface EditalProposalScope {
  readonly params: EditalBoundaryParams;
  readonly officialPins?: { readonly TR?: RequestedOfficialPin };
  readonly preliminaryPins?: { readonly TR?: RequestedPreliminaryPin };
}

export interface ProposalContext {
  readonly bound: boolean;
  readonly approved: boolean;
  readonly catalogVersion: string | null;
  readonly governed: GovernedCaptureView | null;
  readonly itemsQuantity: BoundDocumentCompositionView["itemsQuantity"];
  /** Campos que admitem proposta: os que a tela registra e os que só aparecem na minuta (dado de outra tela ou trecho de IA do modelo). */
  readonly pending: readonly ProposalField[];
  /** Entre os pendentes, os que são trecho de IA do modelo (a chave é a do próprio trecho). */
  readonly aiSlots: ReadonlySet<string>;
}

/** Lacunas da minuta com política e sem registro por esta tela: a proposta fica só no texto da minuta, identificada. */
function draftOnlyFields(kind: DocumentProposalKind, catalog: VariableCatalog2, missing: readonly string[], known: ReadonlySet<string>): ProposalField[] {
  const policy = DOCUMENT_PROPOSAL_PROFILES[kind].policy;
  return catalog.vars.filter((v) => missing.includes(v.name) && !known.has(v.name) && Object.hasOwn(policy, v.name) && isSuggestible(v))
    .map((v) => ({ name: v.name, label: labelOfVariable(v, v.name), type: v.type }));
}

function assemble(kind: DocumentProposalKind, p: Omit<ProposalContext, "pending" | "aiSlots"> & { readonly catalog: VariableCatalog2 | null; readonly missing: readonly string[]; readonly aiSlots: readonly string[] }): ProposalContext {
  const { catalog, missing, aiSlots, ...view } = p;
  // Campo com texto já registrado em documento anterior é oferecido na captura, sem IA: não é pedido de novo aqui.
  const fields: ProposalField[] = (p.governed?.blockingFields ?? []).filter((f) => f.suggestedValue === undefined).map((f) => ({ name: f.name, label: f.label, type: f.type }));
  const known = new Set((p.governed?.blockingFields ?? []).map((f) => f.name));
  const slots = [...new Set(aiSlots)].filter((s) => Object.hasOwn(DOCUMENT_PROPOSAL_PROFILES[kind].policy, s)).map((s) => ({ name: s, label: slotPolicy(s).label, type: "text" }));
  return { ...view, pending: [...fields, ...(catalog ? draftOnlyFields(kind, catalog, missing, known) : []), ...slots], aiSlots: new Set(slots.map((s) => s.name)) };
}

/** Campos da minuta já lida pela tela que admitem proposta (sem nova leitura). */
export function proposalContextOf(view: BoundDocumentCompositionView, kind: Exclude<DocumentProposalKind, "edital">): ProposalContext {
  const version = view.governed?.catalogVersion ?? null;
  const catalog = version && templateCompositionPortsConfigured() ? getTemplateCompositionPorts().catalog.byVersion(version) : null;
  return assemble(kind, {
    bound: view.model.status === "BOUND", approved: view.draft?.status === "aprovado", catalogVersion: version, governed: view.governed, itemsQuantity: view.itemsQuantity ?? null,
    catalog: catalog && isCatalogV2(catalog) ? catalog : null, missing: view.preflight?.status === "READY_FOR_COMPOSITION" ? view.preflight.missingValues : [], aiSlots: [],
  });
}

/** A IA teria o que propor aqui? Campo de decisão humana não conta. */
export const hasProposableFields = (view: BoundDocumentCompositionView, kind: Exclude<DocumentProposalKind, "edital">): boolean =>
  proposalContextOf(view, kind).pending.some((f) => proposalModeOf(f.name, DOCUMENT_PROPOSAL_PROFILES[kind].policy) !== "human");

const UNBOUND: ProposalContext = { bound: false, approved: false, catalogVersion: null, governed: null, itemsQuantity: null, pending: [], aiSlots: new Set() };

export async function loadProposalContext(kind: DocumentProposalKind, p: {
  readonly organizationId: number; readonly processId: string; readonly actorUserId: number; readonly correlationId: string; readonly edital?: EditalProposalScope;
}): Promise<ProposalContext> {
  if (kind !== "edital") {
    return proposalContextOf(await getBoundDocumentComposition({
      organizationId: p.organizationId, processId: p.processId, documentKind: kind, actorUserId: p.actorUserId, correlationId: p.correlationId,
    }), kind);
  }
  if (!p.edital || !templateCompositionPortsConfigured()) return UNBOUND;
  const ports = getTemplateCompositionPorts();
  const resolution = await resolveEditalTemplate({ ports, now: () => new Date().toISOString() }, p.organizationId, p.edital.params);
  if (resolution.status !== "BOUND") return UNBOUND;
  const [revision, preflight, draft] = await Promise.all([
    ports.repository.getRevision(p.organizationId, resolution.template.revisionId),
    preflightTemplatedDocument({
      organizationId: p.organizationId, subjectId: p.processId, documentKind: "edital", documentType: "edital", scope: resolution.normalizedScope,
      expectedRevisionId: resolution.template.revisionId, title: "Edital (proposta assistida)", actorUserId: p.actorUserId, correlationId: p.correlationId,
      officialPins: p.edital.officialPins?.TR ? { TR: p.edital.officialPins.TR } : {},
      ...(p.edital.preliminaryPins?.TR ? { preliminaryPins: { TR: p.edital.preliminaryPins.TR } } : {}),
    }, ports),
    getGeneratedDocumentByKind(p.processId, p.organizationId, "edital"),
  ]);
  const catalog = revision ? ports.catalog.byVersion(revision.variableCatalogVersion) : null;
  if (!revision || !catalog || !isCatalogV2(catalog)) return UNBOUND;
  if (preflight.status !== "READY_FOR_COMPOSITION") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O Edital ainda não pode ser elaborado: resolva os impedimentos indicados na tela antes de pedir a minuta assistida." });
  }
  const missing = preflight.draftGaps?.missingValues ?? [];
  const governed = await computeGovernedCapture({
    organizationId: p.organizationId, processId: p.processId, catalog, pendingPaths: [...missing, ...(preflight.draftGaps?.pendingDecisions ?? [])].map((n) => `vars.${n}`),
  });
  return assemble("edital", {
    bound: true, approved: draft?.status === "aprovado", catalogVersion: catalog.version, governed, itemsQuantity: null, catalog, missing,
    aiSlots: templateRequirementsAny(revision.ast).aiSlots,
  });
}
