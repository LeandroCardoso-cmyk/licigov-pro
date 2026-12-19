/**
 * DOC-MODELS — integridade dos pacotes CANDIDATOS curados (sem a fonte, que não é versionada):
 * catálogo válido, AST válida contra o catálogo, hash semântico e hash do mapeamento conferem com o declarado (nenhuma edição manual da AST
 * ou do mapeamento depois da compilação), regras válidas, revisão jurídica PENDENTE, candidato nunca publicável/adotável, nenhum dado
 * institucional real conhecido na AST e nenhuma marcação `{{ }}` residual.
 */
import { describe, expect, it } from "vitest";
import { validateVariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { validateTemplateAst2 } from "../../domain/institutionalTemplates/ast2";
import { revisionSemanticHash, templateHash } from "../../domain/institutionalTemplates/semanticHash";
import { validateModelRules } from "../../domain/institutionalTemplates/modelRules";
import { effectiveLegalReviewStatus, legalReviewIssues } from "../../domain/institutionalTemplates/legalReviewStatus";
import { TEMPLATE_DOCUMENT_KINDS } from "../../domain/institutionalTemplates/types";
import { MODEL_PACKAGES, getModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { CANDIDATE_MODEL_PACKAGES } from "../../services/institutionalTemplates/candidateModelPackages";
import { MODEL_REGISTRATION_PRESETS } from "../../services/institutionalTemplates/modelRegistrationService";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";

/** Referências institucionais REAIS conhecidas do acervo (organização 1): nunca podem chegar à AST de um modelo. */
const REAL_MARKERS = [/Moreira Sales/i, /Decreto Municipal n[ºo°]\s*334/i, /cardosomsales/i];

/** Todos os textos (valores string) da AST — o que pode chegar ao documento. */
function stringsOf(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((x) => stringsOf(x, out));
  else if (node && typeof node === "object") Object.values(node).forEach((x) => stringsOf(x, out));
  return out;
}

describe("DOC-MODELS — pacotes candidatos curados", () => {
  it("existem candidatos e todos estão no registro de pacotes", () => {
    expect(CANDIDATE_MODEL_PACKAGES.length).toBeGreaterThan(0);
    // MODEL-DISTRIBUTION-BATCH-01: o pacote curado liberado por pino (DFD, ETP) é representado por cópia SEM `candidate`; conteúdo idêntico
    for (const p of CANDIDATE_MODEL_PACKAGES) {
      const inRegistry = MODEL_PACKAGES.find((x) => x.modelKey === p.modelKey && x.provenance.sourceLogicalVersion === p.provenance.sourceLogicalVersion)!;
      expect(inRegistry, p.slug).toBeTruthy();
      if (inRegistry !== p) expect({ ...inRegistry, candidate: true }).toEqual(p);
    }
  });

  for (const p of CANDIDATE_MODEL_PACKAGES) {
    describe(p.slug, () => {
      it("catálogo, AST e regras válidos; hashes conferem com a compilação declarada", () => {
        expect(TEMPLATE_DOCUMENT_KINDS).toContain(p.documentKind);
        const cv = validateVariableCatalog2(p.catalog);
        expect(cv.ok ? [] : cv.issues).toEqual([]);
        const av = validateTemplateAst2(p.ast, p.catalog);
        expect(av.ok ? [] : av.issues).toEqual([]);
        expect(revisionSemanticHash({ ast: p.ast, variableCatalogVersion: p.catalog.version })).toBe(p.report.astSemanticHash);
        expect(templateHash(p.mapping)).toBe(p.provenance.mappingSha256);
        expect(p.provenance.catalogVersion).toBe(p.catalog.version);
        expect(p.mapping.catalogVersion).toBe(p.catalog.version);
        expect(p.provenance.modelKey).toBe(p.modelKey);
        expect(p.provenance.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
        const rv = validateModelRules(p.rules, p.catalog);
        expect(rv.ok ? [] : rv.issues).toEqual([]);
      });

      it("revisão jurídica PENDENTE (sem aprovação alegada); candidato fora de presets/adoção/registro vigente, salvo versão exata liberada por pino do lote 1", () => {
        expect(p.candidate).toBe(true);
        const released = PLATFORM_DISTRIBUTION_PINS.some((pin) => pin.releasesCandidate && pin.modelKey === p.modelKey && pin.sourceLogicalVersion === p.provenance.sourceLogicalVersion);
        expect(effectiveLegalReviewStatus(p.legalReview)).toBe("PENDENTE_REVISAO_JURIDICA");
        expect(legalReviewIssues(p.legalReview)).toEqual([]);
        expect(p.legalReview.inSystemEvidence).toBeNull();
        expect(MODEL_REGISTRATION_PRESETS.some((x) => x.presetId === p.modelKey && x.slug === p.slug && x.sourceLogicalVersion === p.provenance.sourceLogicalVersion)).toBe(released);
        expect(adoptablePackages()).not.toContain(p); // o pacote-fonte candidato em si nunca é o distribuído
        expect(adoptablePackages().some((x) => x.provenance.sourceLogicalVersion === p.provenance.sourceLogicalVersion && x.modelKey === p.modelKey)).toBe(released);
        expect(getModelPackage(p.modelKey)).not.toBe(p);
      });

      it("AST sem dado institucional real conhecido e sem marcação residual", () => {
        const text = stringsOf(p.ast).join("\n");
        for (const re of REAL_MARKERS) expect(text, String(re)).not.toMatch(re);
        expect(text).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|NÃO EXPORTAR/);
      });
    });
  }
});
