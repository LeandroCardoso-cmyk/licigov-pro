/**
 * MODEL-ONBOARDING-FAST-01 — elegibilidade de distribuição (pura): só o BLL 1.0.1-draft é distribuído; candidatos, pinos divergentes e
 * configurações ambíguas são recusados (fail-closed). Nenhuma candidata é promovida.
 */
import { describe, it, expect } from "vitest";
import { PLATFORM_DISTRIBUTION_PINS, matchesDistributionPin, selectDistributable, DISTRIBUTION_ELIGIBILITY_VERSION } from "../../domain/institutionalTemplates/distributionEligibility";
import { MODEL_PACKAGES, distributablePackages, getModelPackage, STATIC_PACKAGE_SOURCE, distributableOf } from "../../services/institutionalTemplates/modelPackages";
import { MODEL_REGISTRATION_PRESETS } from "../../services/institutionalTemplates/modelRegistrationService";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";

const BLL = MODEL_PACKAGES.find((p) => p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft")!;
const PIN = PLATFORM_DISTRIBUTION_PINS[0];

describe("MODEL-ONBOARDING-FAST-01 — elegibilidade de distribuição", () => {
  it("baseline versionado: exatamente um pino (BLL 1.0.1-draft) e ele casa com o pacote real", () => {
    expect(DISTRIBUTION_ELIGIBILITY_VERSION).toMatch(/^platform-distribution\/1/);
    expect(PLATFORM_DISTRIBUTION_PINS.map((p) => `${p.modelKey}@${p.sourceLogicalVersion}`)).toEqual(["EDITAL_PREGAO_ELETRONICO_BLL@1.0.1-draft"]);
    expect(Object.isFrozen(PLATFORM_DISTRIBUTION_PINS) && Object.isFrozen(PIN)).toBe(true);
    expect(matchesDistributionPin(BLL, PIN)).toBe(true);
  });

  it("todas as entradas de runtime distribuem SÓ o BLL (catálogo, presets, plano de adoção, fonte estática)", () => {
    const keys = (xs: readonly { modelKey: string }[]) => xs.map((p) => p.modelKey);
    expect(keys(distributablePackages())).toEqual(["EDITAL_PREGAO_ELETRONICO_BLL"]);
    expect(keys(adoptablePackages())).toEqual(["EDITAL_PREGAO_ELETRONICO_BLL"]);
    expect(keys(distributableOf(STATIC_PACKAGE_SOURCE))).toEqual(["EDITAL_PREGAO_ELETRONICO_BLL"]);
    expect(MODEL_REGISTRATION_PRESETS.map((p) => p.presetId)).toEqual(["EDITAL_PREGAO_ELETRONICO_BLL"]);
    expect(getModelPackage("EDITAL_PREGAO_ELETRONICO_BLL")?.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
  });

  it("nenhum candidato é distribuível — nem se listado com pino exato (CD DR01, CD-PROG-01, BLL 1.0.2, ARP…)", () => {
    const candidates = MODEL_PACKAGES.filter((p) => p.candidate);
    expect(candidates.length).toBeGreaterThan(10);
    for (const c of candidates) expect(getModelPackage(c.modelKey)?.candidate ?? false, c.modelKey).toBe(false);
    // mesmo um pino "perfeito" para um candidato não o torna distribuível
    const bll102 = MODEL_PACKAGES.find((p) => p.modelKey === BLL.modelKey && p.candidate)!;
    expect(bll102).toBeTruthy();
    expect(matchesDistributionPin(bll102, { ...PIN, sourceLogicalVersion: bll102.provenance.sourceLogicalVersion, sourceSha256: bll102.provenance.sourceSha256 })).toBe(false);
    expect(matchesDistributionPin({ ...BLL, candidate: true }, PIN)).toBe(false);
  });

  it("pino divergente em qualquer dimensão ⇒ não distribuído (sha da fonte, hash semântico, catálogo, versão)", () => {
    for (const k of ["sourceSha256", "semanticHash", "catalogSha256", "catalogVersion", "sourceLogicalVersion", "modelKey"] as const) {
      expect(matchesDistributionPin(BLL, { ...PIN, [k]: k.endsWith("Version") || k === "modelKey" ? "x" : "0".repeat(64) }), k).toBe(false);
    }
    // conteúdo adulterado com a MESMA declaração de procedência ⇒ hash recalculado diverge
    const tampered = { ...BLL, ast: { ...(BLL.ast as object), adulterado: true } };
    expect(matchesDistributionPin(tampered, PIN)).toBe(false);
    expect(selectDistributable([tampered])).toEqual([]);
  });

  it("configuração ambígua é fail-closed: pino duplicado ou dois pacotes distribuíveis com a mesma chave ⇒ lança", () => {
    expect(() => selectDistributable([BLL], [PIN, PIN])).toThrow(/mais de um pino/);
    expect(() => selectDistributable([BLL, { ...BLL }])).toThrow(/mais de um pacote/);
    expect(selectDistributable([], [])).toEqual([]);
  });
});
