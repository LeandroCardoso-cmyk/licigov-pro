/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MINUTA-REUSE-01 — a MESMA massa sintética da auditoria dos marcadores, composta pelo motor REAL (`composeTemplate`, PROGRESSIVE) com os modelos do
 * catálogo da plataforma. As propostas são gravadas (nenhuma IA é chamada). Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import stored from "../fixtures/minuta-reuse-proposals.json";
import { createDraftRevision, transitionRevision, type TemplateAST2 } from "../../domain/institutionalTemplates";
import { composeTemplate, type ComposedDocument } from "../../domain/institutionalTemplates/composer";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { REVIEW_DOCUMENTS, type ReviewDocument } from "../../domain/processReview";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { progressiveScopeFor } from "../../services/institutionalTemplates/templateCompositionService";

const ORG = 975101;
const SLUG: Readonly<Record<ReviewDocument, string>> = { dfd: "dfd", etp: "etp", pesquisa_precos: "pesquisa-precos", tr: "tr-bens-servicos", edital: "edital-pregao-eletronico-bll" };
const OBJECT = "Aquisição sintética de material de expediente";

export interface StoredProposal { readonly name: string; readonly kind: string; readonly value: string }
export const PROPOSALS = stored as Readonly<Record<ReviewDocument, readonly StoredProposal[]>>;

/** Processo sem registros: só o que a criação do processo e o cadastro do órgão já trazem. */
export const EMPTY_PROCESS: Readonly<Record<string, unknown>> = Object.freeze({
  "instituicao.municipioNome": "Município Fictício", "instituicao.municipioSede": "Município Fictício", "instituicao.municipioUfExtenso": "Paraná",
  "instituicao.municipioEndereco": "Rua da Homologação, 100, Centro, Município Fictício - PR",
  "processo.ano": 2026, "processo.numeroProcesso": "2026/000002", "processo.objetoResumido": OBJECT, "processo.objetoCompleto": OBJECT,
});

export const packageOf = (kind: ReviewDocument): any => MODEL_PACKAGES.find((p) => p.catalog.version.startsWith(`${SLUG[kind]}/`))!;
export const variableOf = (kind: ReviewDocument, name: string): VariableDef2 | undefined => packageOf(kind).catalog.vars.find((v: VariableDef2) => v.name === name);

function setPath(root: Record<string, any>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cur = root;
  for (const x of parts.slice(0, -1)) cur = cur[x] ??= {};
  cur[parts[parts.length - 1]] = value;
}
function ok<T>(r: { ok: true; value: T } | { ok: false; issues: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 900));
  return r.value;
}

export function composeSynthetic(kind: ReviewDocument, values: Readonly<Record<string, unknown>> = EMPTY_PROCESS): ComposedDocument {
  const { catalog, ast, rules, slug } = packageOf(kind);
  const identity = { id: "tplid_a", organizationId: ORG, documentKind: kind, slug, createdAt: "2026-12-14T00:00:00Z", createdByUserId: 7 } as any;
  const draft = ok<any>(createDraftRevision({ id: "tplrev_a", identity, revision: 1, ast: ast as TemplateAST2, catalog, sourceFormat: "NATIVE" } as any) as any);
  const approved = ok<any>(transitionRevision(draft, { to: "APPROVED", approvalDecisionId: "x" } as any, identity, catalog) as any);
  const revision = ok<any>(transitionRevision(approved, { to: "PUBLISHED", publishDecisionId: "y" } as any, identity, catalog) as any);
  const data: Record<string, any> = { LIFECYCLE: { ciclo: { estado: "x", geracao: 1, revisao: 1 } }, NORMATIVE: { referenceSet: { version: "1" } } };
  for (const v of catalog.vars as VariableDef2[]) if (values[v.name] !== undefined) setPath((data[v.source] ??= {}), v.path, values[v.name]);
  const declared = new Set((catalog.vars as VariableDef2[]).map((v) => v.name));
  return ok(composeTemplate({
    organizationId: ORG, identity, revision, catalog, pin: { identityId: revision.identityId, revisionId: revision.id, semanticHash: revision.semanticHash },
    sources: Object.fromEntries(Object.entries(data).map(([s, d]) => [s, { organizationId: ORG, data: d }])), officialDocuments: {},
    ...(kind === "edital" ? { preliminaryDocuments: { TR: { organizationId: ORG, kind: "TR", documentId: "d", revision: 1, contentHash: "b".repeat(64), title: "Termo de Referência", draftStatus: "rascunho", structuredParamsDigest: null } } } : {}),
    aiNarratives: PROPOSALS[kind].map((x) => ({ organizationId: ORG, slotKey: declared.has(x.name) ? `campo:${x.name}` : x.name, executionId: "e", text: x.value, kind: x.kind })),
    modelRules: rules, identityFingerprint: "fp", generatedDocumentId: "g", createdAt: "2026-12-27T12:00:00.000Z", draftMode: "PROGRESSIVE", progressiveScope: progressiveScopeFor(kind as any),
  } as any) as any);
}

export const reviewMarks = (text: string): string[] => text.match(/\[REVISAR:[^\]\n]*\]/g) ?? [];

/** Ocorrências por documento e total, contadas no TEXTO da minuta. */
export function countOccurrences(values: Readonly<Record<string, unknown>> = EMPTY_PROCESS): Record<ReviewDocument, number> & { total: number } {
  const per = Object.fromEntries(REVIEW_DOCUMENTS.map((k) => [k, reviewMarks(composeSynthetic(k, values).content.text).length])) as Record<ReviewDocument, number>;
  return { ...per, total: Object.values(per).reduce((a, b) => a + b, 0) };
}
