/**
 * DOC-MODELS — Frente F: adoção e atualização são GENÉRICAS por tipo documental, e os candidatos curados NÃO são adotáveis.
 *
 * - `adoptablePackages()` / `getModelPackage()` nunca devolvem pacote candidato. Promover candidato exige autorização
 *   institucional própria e não acontece por código.
 * - O plano de adoção e o merge de 3 vias funcionam para os novos tipos (contrato, termos, parecer, Direta, Ata, Pesquisa, PB)
 *   com os ASTs REAIS dos pacotes. As visões "adotadas" abaixo são SINTÉTICAS e só provam o mecanismo; nenhum órgão adotou nada.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, expect, it } from "vitest";
import { CANDIDATE_MODEL_PACKAGES } from "../../services/institutionalTemplates/candidateModelPackages";
import { getModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { planAdoption, type PlatformPackageView } from "../../domain/institutionalTemplates/adoptionPlan";
import { canonicalJson, mergeTemplates3 } from "../../domain/institutionalTemplates/templateMerge3";
import type { TemplateAST2 } from "../../domain/institutionalTemplates/ast2";

const viewOf = (p: (typeof CANDIDATE_MODEL_PACKAGES)[number], semanticHash: string): PlatformPackageView => ({
  modelKey: p.modelKey, displayName: p.displayName, documentKind: p.documentKind, slug: p.slug, version: p.provenance.sourceLogicalVersion,
  semanticHash, declaredScope: (p.declaredScope ?? {}) as Record<string, string>, legalReviewStatus: "PENDING",
});

/** Primeiro texto do AST (caminho determinístico) — para simular uma alteração da plataforma numa nova versão. */
function mutateFirstText(ast: TemplateAST2, suffix: string): TemplateAST2 {
  const clone = JSON.parse(JSON.stringify(ast)) as TemplateAST2;
  const visit = (n: unknown): boolean => {
    if (Array.isArray(n)) return n.some(visit);
    if (n && typeof n === "object") {
      const o = n as Record<string, unknown>;
      if (o["t"] === "text" && typeof o["v"] === "string") { o["v"] = `${o["v"] as string}${suffix}`; return true; }
      return Object.values(o).some(visit);
    }
    return false;
  };
  expect(visit(clone.root)).toBe(true);
  return clone;
}

describe("DOC-MODELS — Frente F: adoção/atualização com os novos tipos documentais", () => {
  it("os 19 candidatos curados só são adotáveis se a versão EXATA consta de um pino liberador (lote 1); os demais nunca (promoção exige ato próprio, não código)", () => {
    expect(CANDIDATE_MODEL_PACKAGES).toHaveLength(19);
    const released = (c: { modelKey: string; provenance: { sourceLogicalVersion: string } }) =>
      PLATFORM_DISTRIBUTION_PINS.some((pin) => pin.releasesCandidate && pin.modelKey === c.modelKey && pin.sourceLogicalVersion === c.provenance.sourceLogicalVersion);
    const adoptable = new Set(adoptablePackages().map((p) => `${p.modelKey}@${p.provenance.sourceLogicalVersion}`));
    let free = 0;
    for (const c of CANDIDATE_MODEL_PACKAGES) {
      expect(c.candidate, c.slug).toBe(true); // o pacote-fonte curado segue candidato; a liberação é do pino, aplicada no registro
      const id = `${c.modelKey}@${c.provenance.sourceLogicalVersion}`;
      expect(adoptable.has(id), c.slug).toBe(released(c));
      if (!released(c)) { free++; expect(getModelPackage(c.modelKey)?.provenance.sourceLogicalVersion === c.provenance.sourceLogicalVersion, c.slug).toBe(false); }
    }
    expect(free).toBe(17); // DFD e ETP liberados; as bases de PP e TR (sem DR01) seguem candidatas
  });

  it("o plano de adoção é genérico por tipo: NOT_ADOPTED → DERIVE; adotado sem personalização → ATUAL; nova versão → atualização", () => {
    const kinds = new Set(CANDIDATE_MODEL_PACKAGES.map((p) => p.documentKind));
    for (const k of ["contrato", "aditivo", "apostilamento", "extincao", "parecer", "contr_direta", "ata_rp", "pesquisa_precos", "projeto_basico"]) expect(kinds.has(k as never), k).toBe(true);
    for (const p of CANDIDATE_MODEL_PACKAGES) {
      const h = canonicalJson(p.ast).length.toString(16).padStart(8, "0");
      const [fresh] = planAdoption([viewOf(p, h)], []);
      expect([fresh.state, fresh.action], p.slug).toEqual(["NOT_ADOPTED", "DERIVE"]);
      const adopted = { identityId: `syn-${p.slug}`, slug: p.slug, modelKey: p.modelKey, adoptedVersion: p.provenance.sourceLogicalVersion, adoptedPackageSemanticHash: h, latestRevision: { id: "r1", revision: 1, status: "draft", semanticHash: h }, activelyBound: false };
      const [current] = planAdoption([viewOf(p, h)], [adopted]);
      expect(current.state, p.slug).toBe("ADOPTED_CURRENT");
      const [update] = planAdoption([{ ...viewOf(p, `${h}-v2`), version: `${p.provenance.sourceLogicalVersion}+next` }], [adopted]);
      expect(update.state, p.slug).toBe("UPDATE_AVAILABLE");
      expect(update.adopted[0].customization, p.slug).toBe("NOT_CUSTOMIZED");
    }
  });

  it("merge de 3 vias sobre os ASTs reais: sem mudança ⇒ idêntico; mudança só da plataforma ⇒ aplicada sem conflito; colisão ⇒ conflito explícito, versão do órgão preservada", () => {
    for (const p of CANDIDATE_MODEL_PACKAGES) {
      const base = p.ast as TemplateAST2;
      const same = mergeTemplates3({ base, org: base, platform: base });
      expect(same.conflicts, p.slug).toEqual([]);
      expect(canonicalJson(same.ast), p.slug).toBe(canonicalJson(base));

      const platform = mutateFirstText(base, " (texto da nova versão da plataforma)");
      const up = mergeTemplates3({ base, org: base, platform });
      expect(up.unresolved, p.slug).toEqual([]);
      expect(canonicalJson(up.ast), p.slug).toBe(canonicalJson(platform));

      const org = mutateFirstText(base, " (redação do órgão)");
      const clash = mergeTemplates3({ base, org, platform });
      expect(clash.conflicts.length, p.slug).toBeGreaterThan(0);
      expect(canonicalJson(clash.ast), p.slug).toBe(canonicalJson(org));   // sem decisão ⇒ nunca sobrescrita silenciosa
    }
  });
});
