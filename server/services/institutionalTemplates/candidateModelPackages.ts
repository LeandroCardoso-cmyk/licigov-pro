/**
 * DOC-MODELS — pacotes CANDIDATOS dos modelos-mestre (exceto o Edital BLL vigente). Cada pasta em
 * `server/domain/institutionalTemplates/models/<slug>/` traz mapeamento e catálogo CURADOS (não mecânicos), AST compilada do Markdown-fonte
 * (SHA-256 em `provenance.json`/`sourcePackage.json`; a fonte NÃO é versionada) e revisão jurídica PENDENTE.
 *
 * Um candidato NÃO é publicável nem registrável pela API (`ModelRegistrationService` exige autorização explícita), NÃO aparece nos presets
 * nem na adoção assistida e NÃO cria binding. Elaboração técnica assistida ≠ revisão jurídica ≠ aprovação/ativação institucional.
 * ARQUIVO GERADO a partir do registro curado da missão (não editar à mão a lista; editar o registro e regenerar).
 */
import type { TemplateAST2, VariableCatalog2 } from "../../domain/institutionalTemplates";
import type { MasterMapping } from "../../domain/institutionalTemplates/masterCompiler";
import type { LegalReviewRepresentation } from "../../domain/institutionalTemplates/legalReviewStatus";
import type { ModelRules } from "../../domain/institutionalTemplates/modelRules";
import type { TemplateDocumentKind } from "../../domain/institutionalTemplates/types";
import type { ModelPackage } from "./modelPackages";
import dfdAst from "../../domain/institutionalTemplates/models/dfd/ast.json";
import dfdCatalog from "../../domain/institutionalTemplates/models/dfd/catalog.v2.json";
import dfdMapping from "../../domain/institutionalTemplates/models/dfd/mapping.json";
import dfdProvenance from "../../domain/institutionalTemplates/models/dfd/provenance.json";
import dfdReport from "../../domain/institutionalTemplates/models/dfd/report.json";
import dfdRules from "../../domain/institutionalTemplates/models/dfd/rules.json";
import dfdSource from "../../domain/institutionalTemplates/models/dfd/sourcePackage.json";
import dfdLegalReview from "../../domain/institutionalTemplates/models/dfd/legalReview.json";

interface CandidateFiles {
  readonly documentKind: TemplateDocumentKind; readonly slug: string; readonly displayName: string;
  readonly declaredScope: ModelPackage["declaredScope"];
  readonly ast: unknown; readonly catalog: unknown; readonly mapping: unknown; readonly provenance: ModelPackage["provenance"];
  readonly report: unknown; readonly rules: unknown; readonly sourcePackage: unknown; readonly legalReview: unknown;
}

function candidate(f: CandidateFiles): ModelPackage {
  const mapping = f.mapping as MasterMapping;
  return Object.freeze({
    modelKey: mapping.modelKey, documentKind: f.documentKind, slug: f.slug, displayName: f.displayName,
    declaredScope: Object.freeze({ ...f.declaredScope }),
    ast: f.ast as TemplateAST2, catalog: f.catalog as VariableCatalog2, mapping, provenance: f.provenance,
    report: f.report as ModelPackage["report"], rules: f.rules as ModelRules,
    approvedPackage: f.sourcePackage as Record<string, unknown>, candidate: true,
    legalReview: f.legalReview as LegalReviewRepresentation,
  });
}

export const CANDIDATE_MODEL_PACKAGES: readonly ModelPackage[] = Object.freeze([
  candidate({
    documentKind: "dfd", slug: "dfd", displayName: "DFD — Documento de Formalização da Demanda", declaredScope: {  },
    ast: dfdAst, catalog: dfdCatalog, mapping: dfdMapping, provenance: dfdProvenance, report: dfdReport, rules: dfdRules,
    sourcePackage: dfdSource, legalReview: dfdLegalReview,
  }),
]);
