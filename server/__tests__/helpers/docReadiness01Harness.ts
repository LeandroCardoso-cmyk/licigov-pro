/**
 * DOC-READINESS-01 — harness GENÉRICO de composição sintética de um pacote de modelo (qualquer tipo documental) pelo motor
 * compartilhado. Reutiliza `sampleValue` do harness BLL; tenant SINTÉTICO 975101; sem banco, rede ou IA real. Os trechos de IA são
 * marcadores neutros para redação humana (nenhum texto se apresenta como revisado).
 */
import {
  createDraftRevision, transitionRevision,
  type TemplateAST2, type TemplateIdentity, type VariableDef2,
} from "../../domain/institutionalTemplates";
import { composeTemplate, type CanonicalSourceSnapshot, type OfficialDocumentPin } from "../../domain/institutionalTemplates/composer";
import type { DocRefKind2 } from "../../domain/institutionalTemplates/ast2";
import type { VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import type { ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { sampleValue, type Scenario } from "./institutionalTemplatesBllHarness";

export const DR01_SYNTHETIC_ORG = 975101;

function walk(node: unknown, visit: (n: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) node.forEach((x) => walk(x, visit));
  else if (node && typeof node === "object") { visit(node as Record<string, unknown>); Object.values(node).forEach((x) => walk(x, visit)); }
}

function setPath(root: Record<string, unknown>, p: string, value: unknown): void {
  const segs = p.split(".");
  let cur = root;
  segs.slice(0, -1).forEach((seg) => { cur[seg] = (cur[seg] as Record<string, unknown> | undefined) ?? {}; cur = cur[seg] as Record<string, unknown>; });
  cur[segs[segs.length - 1]] = value;
}

export function syntheticSources(p: ModelPackage, overrides: Scenario = {}): Partial<Record<VariableSource2, CanonicalSourceSnapshot>> {
  const known = new Set(p.catalog.vars.map((v) => v.name));
  for (const k of Object.keys(overrides)) if (!known.has(k)) throw new Error(`variável fora do catálogo ${p.catalog.version}: ${k}`);
  const data: Partial<Record<VariableSource2, Record<string, unknown>>> = {};
  for (const def of p.catalog.vars as readonly VariableDef2[]) {
    const value = Object.prototype.hasOwnProperty.call(overrides, def.name) ? overrides[def.name] : sampleValue(def);
    if (value === undefined) continue;
    setPath((data[def.source] ??= {}), def.path, value);
  }
  const out: Partial<Record<VariableSource2, CanonicalSourceSnapshot>> = {};
  for (const [k, v] of Object.entries(data)) out[k as VariableSource2] = { organizationId: DR01_SYNTHETIC_ORG, data: v };
  return out;
}

/** Compõe o pacote com o cenário sintético (todos os campos com amostra; `overrides` por variável). */
/** `docKinds` restringe os documentos oficiais informados (padrão: um de cada tipo citado pelo modelo). */
export function composeSynthetic(p: ModelPackage, overrides: Scenario = {}, draftMode?: "STRICT" | "PROGRESSIVE", docKinds?: readonly DocRefKind2[]) {
  const key = p.slug.replace(/[^a-z0-9]/g, "").slice(0, 12);
  const identity: TemplateIdentity = {
    id: `tplid_dr01_${key}`, organizationId: DR01_SYNTHETIC_ORG, documentKind: p.documentKind, slug: p.slug, createdAt: "2026-12-14T00:00:00Z", createdByUserId: 7,
  };
  const d = createDraftRevision({ id: `tplrev_dr01_${key}`, identity, revision: 1, ast: p.ast as TemplateAST2, catalog: p.catalog, sourceFormat: "NATIVE" });
  if (!d.ok) throw new Error(`rascunho inválido ${p.slug}: ${JSON.stringify(d.issues).slice(0, 600)}`);
  const a = transitionRevision(d.value, { to: "APPROVED", approvalDecisionId: "dec_synthetic_a" }, identity, p.catalog);
  if (!a.ok) throw new Error(JSON.stringify(a.issues));
  const pub = transitionRevision(a.value, { to: "PUBLISHED", publishDecisionId: "dec_synthetic_p" }, identity, p.catalog);
  if (!pub.ok) throw new Error(JSON.stringify(pub.issues));
  const revision = pub.value;
  const kinds = new Set<DocRefKind2>();
  const slots = new Set<string>();
  walk(p.ast, (n) => {
    if (n.t === "docRef") kinds.add(n.kind as DocRefKind2);
    if (n.t === "aiSlot") slots.add(n.slotKey as string);
  });
  const officialDocuments: Partial<Record<DocRefKind2, OfficialDocumentPin>> = {};
  for (const k of docKinds ?? kinds) {
    officialDocuments[k] = { organizationId: DR01_SYNTHETIC_ORG, documentId: `odoc_${k}`, lineageId: `odln_${k}`, version: 1, contentHash: "b".repeat(64), title: `Documento sintético ${k}` };
  }
  return composeTemplate({
    organizationId: DR01_SYNTHETIC_ORG, identity, revision, catalog: p.catalog,
    pin: { identityId: revision.identityId, revisionId: revision.id, semanticHash: revision.semanticHash },
    sources: syntheticSources(p, overrides), officialDocuments,
    aiNarratives: [...slots].map((slotKey) => ({ organizationId: DR01_SYNTHETIC_ORG, slotKey, executionId: `fixture_${slotKey}`, text: `[Trecho a ser redigido pelo servidor — ${slotKey}.]` })),
    modelRules: p.rules, ...(draftMode ? { draftMode } : {}),
    identityFingerprint: "fp-dr01", generatedDocumentId: `gdoc_dr01_${key}`, createdAt: "2026-12-14T12:00:00.000Z",
  });
}
