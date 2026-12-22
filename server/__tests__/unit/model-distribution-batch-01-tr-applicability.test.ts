/**
 * MODEL-DISTRIBUTION-BATCH-01 (decisão D3) — aplicabilidade do TR de bens e serviços (distribuído com escopo vazio).
 * O vínculo de escopo vazio atende qualquer processo; o controle funcional é a regra GOVERNADA do pacote: objeto classificado como "obra" não compõe
 * este modelo (a orientação textual sozinha não basta), e a natureza ausente nunca é presumida (campo obrigatório). Evidência: composição pura, sintética.
 */
import { describe, expect, it } from "vitest";
import { getModelPackage, getModelPackageVersion } from "../../services/institutionalTemplates/modelPackages";
import { composeSynthetic } from "../helpers/docReadiness01Harness";

const TR_KEY = "TR_TERMO_REFERENCIA_BENS_SERVICOS";
const tr = getModelPackage(TR_KEY)!;
const codes = (r: ReturnType<typeof composeSynthetic>) => (r.ok ? [] : r.issues.map((i) => i.code));
const NATUREZA_ENUM = ["bem comum", "bem especial", "serviço comum", "serviço comum de natureza continuada", "serviço especial", "serviço comum de engenharia", "serviço especial de engenharia", "obra"];

describe("D3 — TR bens e serviços (escopo vazio) × natureza do objeto", () => {
  it("o TR distribuído é a DR01, de escopo vazio, e carrega a regra governada de não aplicação a obra (DR01 herda da base)", () => {
    expect(tr.provenance.sourceLogicalVersion).toBe("1.0.0-draft.dr01");
    expect(tr.declaredScope).toEqual({});
    for (const p of [tr, getModelPackageVersion(TR_KEY, "1.0.0-draft")!]) {
      expect(p.rules.rules.map((r) => r.id)).toEqual(["R_TR_BENS_SERVICOS_NAO_APLICA_A_OBRA"]);
      expect(p.rules.catalogVersion).toBe(p.catalog.version);
    }
  });

  it("obra ⇒ composição bloqueada por MODEL_RULE_VIOLATED com a explicação da regra (nenhuma seleção automática incompatível)", () => {
    const r = composeSynthetic(tr, { "processo.naturezaObjeto": "obra" });
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain("MODEL_RULE_VIOLATED");
    expect(JSON.stringify(r)).toMatch(/não se aplica a objeto classificado como obra/);
  });

  it("as demais naturezas do enum NÃO violam a regra de aplicabilidade (bens e serviços, inclusive serviço de engenharia)", () => {
    for (const nature of NATUREZA_ENUM.filter((x) => x !== "obra")) {
      expect(codes(composeSynthetic(tr, { "processo.naturezaObjeto": nature })), nature).not.toContain("MODEL_RULE_VIOLATED");
    }
  });

  it("natureza ausente ⇒ nunca presumida: campo obrigatório do próprio modelo bloqueia a composição", () => {
    const r = composeSynthetic(tr, { "processo.naturezaObjeto": undefined });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/naturezaObjeto/);
  });
});
