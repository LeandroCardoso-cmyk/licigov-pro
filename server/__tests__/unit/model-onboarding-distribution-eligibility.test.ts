/**
 * MODEL-ONBOARDING-FAST-01 / MODEL-DISTRIBUTION-BATCH-01 — elegibilidade de distribuição (pura): são distribuídos SÓ o BLL 1.0.1-draft e o lote 1
 * (DFD, PP DR01, ETP, TR DR01); as demais candidatas, pinos divergentes e configurações ambíguas são recusados (fail-closed).
 */
import { describe, it, expect } from "vitest";
import { PLATFORM_DISTRIBUTION_PINS, matchesDistributionPin, selectDistributable, DISTRIBUTION_ELIGIBILITY_VERSION } from "../../domain/institutionalTemplates/distributionEligibility";
import { MODEL_PACKAGES, distributablePackages, getModelPackage, STATIC_PACKAGE_SOURCE, distributableOf } from "../../services/institutionalTemplates/modelPackages";
import { MODEL_REGISTRATION_PRESETS } from "../../services/institutionalTemplates/modelRegistrationService";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";

const BLL = MODEL_PACKAGES.find((p) => p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft")!;
const PIN = PLATFORM_DISTRIBUTION_PINS[0];
const BATCH01 = ["DFD_FORMALIZACAO_DEMANDA", "PP_PESQUISA_PRECOS", "ETP_ESTUDO_TECNICO_PRELIMINAR", "TR_TERMO_REFERENCIA_BENS_SERVICOS"];
const ELIGIBLE = ["EDITAL_PREGAO_ELETRONICO_BLL", ...BATCH01];

describe("MODEL-ONBOARDING-FAST-01 — elegibilidade de distribuição", () => {
  it("versionado: platform-distribution/2 com exatamente cinco pinos (BLL 1.0.1 preservado + 4 do lote 1) e todos casam com o pacote real", () => {
    expect(DISTRIBUTION_ELIGIBILITY_VERSION).toMatch(/^platform-distribution\/2/);
    expect(PLATFORM_DISTRIBUTION_PINS.map((p) => `${p.modelKey}@${p.sourceLogicalVersion}`)).toEqual([
      "EDITAL_PREGAO_ELETRONICO_BLL@1.0.1-draft", "DFD_FORMALIZACAO_DEMANDA@1.0.0-draft", "PP_PESQUISA_PRECOS@1.0.0-draft.dr01",
      "ETP_ESTUDO_TECNICO_PRELIMINAR@1.0.0-draft", "TR_TERMO_REFERENCIA_BENS_SERVICOS@1.0.0-draft.dr01",
    ]);
    expect(Object.isFrozen(PLATFORM_DISTRIBUTION_PINS) && PLATFORM_DISTRIBUTION_PINS.every((p) => Object.isFrozen(p))).toBe(true);
    expect(matchesDistributionPin(BLL, PIN)).toBe(true);
    // BLL 1.0.1 não libera candidato; só os 4 do lote têm releasesCandidate
    expect(PLATFORM_DISTRIBUTION_PINS.filter((p) => p.releasesCandidate).map((p) => p.modelKey)).toEqual(BATCH01);
    for (const pin of PLATFORM_DISTRIBUTION_PINS) {
      const pkg = MODEL_PACKAGES.find((p) => p.modelKey === pin.modelKey && p.provenance.sourceLogicalVersion === pin.sourceLogicalVersion)!;
      expect(matchesDistributionPin(pkg, pin), pin.modelKey).toBe(true);
      expect(pin.basis.length, pin.modelKey).toBeGreaterThan(20);
    }
  });

  it("os cinco pacotes autorizados (BLL + lote 1) são os ÚNICOS elegíveis em todas as entradas de runtime (catálogo, presets, plano de adoção, fonte estática)", () => {
    const keys = (xs: readonly { modelKey: string }[]) => [...xs.map((p) => p.modelKey)].sort();
    const expected = [...ELIGIBLE].sort();
    expect(keys(distributablePackages())).toEqual(expected);
    expect(keys(adoptablePackages())).toEqual(expected);
    expect(keys(distributableOf(STATIC_PACKAGE_SOURCE))).toEqual(expected);
    expect([...MODEL_REGISTRATION_PRESETS.map((p) => p.presetId)].sort()).toEqual(expected);
    expect(getModelPackage("EDITAL_PREGAO_ELETRONICO_BLL")?.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
    expect(getModelPackage("PP_PESQUISA_PRECOS")?.provenance.sourceLogicalVersion).toBe("1.0.0-draft.dr01");
    expect(getModelPackage("TR_TERMO_REFERENCIA_BENS_SERVICOS")?.provenance.sourceLogicalVersion).toBe("1.0.0-draft.dr01");
    expect(getModelPackage("DFD_FORMALIZACAO_DEMANDA")?.provenance.sourceLogicalVersion).toBe("1.0.0-draft");
    expect(getModelPackage("ETP_ESTUDO_TECNICO_PRELIMINAR")?.provenance.sourceLogicalVersion).toBe("1.0.0-draft");
    // a versão exata distribuída (e só ela) deixa de ser candidata; as bases de PP/TR (sem DR01) continuam candidatas
    expect(MODEL_PACKAGES.filter((p) => !p.candidate).map((p) => `${p.modelKey}@${p.provenance.sourceLogicalVersion}`).sort()).toEqual(
      PLATFORM_DISTRIBUTION_PINS.map((p) => `${p.modelKey}@${p.sourceLogicalVersion}`).sort());
    for (const k of ["PP_PESQUISA_PRECOS", "TR_TERMO_REFERENCIA_BENS_SERVICOS"]) {
      expect(MODEL_PACKAGES.find((p) => p.modelKey === k && p.provenance.sourceLogicalVersion === "1.0.0-draft")?.candidate, k).toBe(true);
    }
  });

  it("nenhum candidato remanescente é distribuível — nem se listado com pino exato (CD DR01, CD-PROG-01, BLL 1.0.2, ARP, PB, bases de PP/TR…)", () => {
    const candidates = MODEL_PACKAGES.filter((p) => p.candidate);
    expect(candidates.length).toBeGreaterThan(10);
    for (const c of candidates) {
      expect(distributablePackages().includes(c), `${c.modelKey}@${c.provenance.sourceLogicalVersion}`).toBe(false);
      // pino sem releasesCandidate nunca casa com candidato, mesmo com identidade exata
      expect(matchesDistributionPin(c, { ...PIN, modelKey: c.modelKey, sourceLogicalVersion: c.provenance.sourceLogicalVersion, sourceSha256: c.provenance.sourceSha256 })).toBe(false);
    }
    // mesmo um pino "perfeito" para um candidato não o torna distribuível
    const bll102 = MODEL_PACKAGES.find((p) => p.modelKey === BLL.modelKey && p.candidate)!;
    expect(bll102).toBeTruthy();
    expect(matchesDistributionPin(bll102, { ...PIN, sourceLogicalVersion: bll102.provenance.sourceLogicalVersion, sourceSha256: bll102.provenance.sourceSha256 })).toBe(false);
    expect(matchesDistributionPin({ ...BLL, candidate: true }, PIN)).toBe(false);
  });

  it("liberação do candidate é fail-closed: pino do lote com qualquer dimensão divergente mantém o pacote candidato e fora da distribuição", () => {
    for (const pin of PLATFORM_DISTRIBUTION_PINS.filter((p) => p.releasesCandidate)) {
      const pkg = MODEL_PACKAGES.find((p) => p.modelKey === pin.modelKey && p.provenance.sourceLogicalVersion === pin.sourceLogicalVersion)!;
      expect(pkg.candidate, "liberado").toBeUndefined();
      for (const k of ["sourceSha256", "semanticHash", "catalogSha256"] as const) {
        expect(matchesDistributionPin(pkg, { ...pin, [k]: "0".repeat(64) }), `${pin.modelKey}:${k}`).toBe(false);
      }
      // o mesmo conteúdo marcado candidate só casa por causa do pino liberador; sem ele (pino sem releasesCandidate) não casa
      const { releasesCandidate: _r, ...plain } = pin;
      expect(matchesDistributionPin({ ...pkg, candidate: true }, pin)).toBe(true);
      expect(matchesDistributionPin({ ...pkg, candidate: true }, plain)).toBe(false);
      // conteúdo adulterado com procedência declarada igual ⇒ hash recalculado diverge ⇒ nada distribuído
      expect(matchesDistributionPin({ ...pkg, candidate: true, ast: { ...(pkg.ast as object), adulterado: true } }, pin)).toBe(false);
    }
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
