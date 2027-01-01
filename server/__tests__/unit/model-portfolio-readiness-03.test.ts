/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MODEL-PORTFOLIO-READINESS-03 — matriz de prontidão × registro real (deriva), aplicabilidade do Projeto Básico e limites conhecidos do portfólio.
 * Composição pura, tenant sintético, sem banco, rede ou IA. Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { CANDIDATE_REGISTRATION_ALLOWLIST } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { distributablePackages, getModelPackageVersion, MODEL_PACKAGES, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { derivePortfolioReadiness, PENDING_DECISIONS, renderPortfolioReadiness, TECHNICAL_GAPS } from "../../services/institutionalTemplates/portfolioReadinessMatrix";
import { composeSynthetic } from "../helpers/docReadiness01Harness";
import type { Scenario } from "../helpers/institutionalTemplatesBllHarness";

const ROOT = resolve(__dirname, "../../..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
const DIR = "docs/audits/model-portfolio-readiness-03";
const m = derivePortfolioReadiness(MODEL_PACKAGES);
const row = (k: string, v: string) => m.rows.find((r) => r.modelKey === k && r.sourceLogicalVersion === v)!;
const codes = (r: ReturnType<typeof composeSynthetic>) => (r.ok ? [] : r.issues.map((i) => i.code));
const mutate = (k: string, f: (p: any) => void) => MODEL_PACKAGES.map((p) => { if (p.modelKey !== k) return p; const c = structuredClone(p) as any; f(c); return c as ModelPackage; });

describe("matriz de prontidão — derivada do registro, nunca declarada", () => {
  it("a fotografia versionada é exatamente a derivada do registro (JSON e Markdown)", () => {
    expect(JSON.parse(read(`${DIR}/matrix.json`))).toEqual(JSON.parse(JSON.stringify(m)));
    expect(read(`${DIR}/MATRIX.md`)).toBe(renderPortfolioReadiness(m));
  });

  it("acusa deriva de REGRAS, que nenhum pino cobre — inclusive num pacote distribuído; o pino continua casando", () => {
    const k = "TR_TERMO_REFERENCIA_BENS_SERVICOS";
    const d = derivePortfolioReadiness(mutate(k, (p) => { p.rules.rules = []; }));
    const before = row(k, "1.0.0-draft.dr01");
    const after = d.rows.find((r) => r.modelKey === k && r.sourceLogicalVersion === "1.0.0-draft.dr01")!;
    expect(after.distributed).toBe(true);
    expect(after.semanticHash).toBe(before.semanticHash);
    expect(after.rules.sha256).not.toBe(before.rules.sha256);
  });

  it("recalcula a identidade: catálogo adulterado ⇒ deixa de constar como distribuído", () => {
    const d = derivePortfolioReadiness(mutate("DFD_FORMALIZACAO_DEMANDA", (p) => { p.catalog.vars[0].description = "adulterado"; }));
    expect(d.rows.find((r) => r.modelKey === "DFD_FORMALIZACAO_DEMANDA")!.distributed).toBe(false);
  });

  it("modelo novo sem curadoria falha: ausência de pendência nunca é presumida", () => {
    const extra = { ...structuredClone(MODEL_PACKAGES[0]), modelKey: "MODELO_NOVO" } as ModelPackage;
    expect(() => derivePortfolioReadiness([...MODEL_PACKAGES, extra])).toThrow(/sem curadoria/);
  });

  it("distribuídos = os 5 pinos vigentes, todos ainda com revisão jurídica pendente; nenhum candidato é distribuído", () => {
    const dist = m.rows.filter((r) => r.distributed);
    expect(dist.map((r) => `${r.modelKey}@${r.sourceLogicalVersion}`).sort()).toEqual(PLATFORM_DISTRIBUTION_PINS.map((p) => `${p.modelKey}@${p.sourceLogicalVersion}`).sort());
    expect(dist.map((r) => r.modelKey)).toEqual(distributablePackages().map((p) => p.modelKey));
    for (const p of PLATFORM_DISTRIBUTION_PINS) expect(row(p.modelKey, p.sourceLogicalVersion)).toMatchObject({ semanticHash: p.semanticHash, catalogSha256: p.catalogSha256, sourceSha256: p.sourceSha256 });
    expect(m.rows.every((r) => r.legalReview === "PENDENTE_REVISAO_JURIDICA")).toBe(true);
    expect(m.rows.filter((r) => r.candidate && r.distributed)).toEqual([]);
  });

  it("hashes da matriz = pinos da allowlist de registro (mesma identidade, fontes independentes)", () => {
    for (const p of CANDIDATE_REGISTRATION_ALLOWLIST) {
      expect(row(p.modelKey, p.sourceLogicalVersion), `${p.modelKey}@${p.sourceLogicalVersion}`).toMatchObject({
        semanticHash: p.semanticHash, catalogSha256: p.catalogSha256, mappingSha256: p.mappingSha256, sourceSha256: p.sourceSha256, catalogVersion: p.catalogVersion });
    }
  });

  it("bloqueios preservados: BLL 1.0.2/DR01, CD-DR01 e CD-PROG retidos; ARP bloqueada; nunca \"prontos\"", () => {
    for (const [k, v] of [["EDITAL_PREGAO_ELETRONICO_BLL", "1.0.2-draft"], ["EDITAL_PREGAO_ELETRONICO_BLL", "1.0.2-draft.dr01"], ["CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01"], ["CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01.cdp1"]] as const) {
      expect(row(k, v)).toMatchObject({ technicalStatus: "RETIDO", distributed: false });
    }
    expect(row("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01.cdp1").registration).toBe("ALLOWLIST_RASCUNHO_DESTINO_EXATO");
    expect(row("RP_ATA_REGISTRO_PRECOS", "1.0.0-draft")).toMatchObject({ technicalStatus: "BLOQUEADO_JURIDICO", note: "SRP_WITHOUT_ATA_LOCAL_PRACTICE", registration: "SEM_ROTA" });
  });

  it("toda versão vigente tem decisão humana pendente; ids existem, toda decisão alcança alguma versão e cada referência existe no texto citado", () => {
    const ids = new Set(PENDING_DECISIONS.map((d) => d.id));
    expect(ids.size).toBe(PENDING_DECISIONS.length);
    for (const r of m.rows) {
      // Revisão do texto integral: decidir cláusulas específicas nunca encerra a parte jurídica de uma versão ainda pendente.
      if (r.technicalStatus !== "BASE_PRESERVADA" && r.legalReview === "PENDENTE_REVISAO_JURIDICA") expect(r.decisions, r.modelKey).toContain("JUR-REV");
      for (const d of r.decisions) expect(ids.has(d), `${r.modelKey}: ${d}`).toBe(true);
      for (const g of r.gaps) expect(TECHNICAL_GAPS[g]).toBeTruthy();
    }
    for (const d of PENDING_DECISIONS) {
      expect(m.rows.some((r) => r.decisions.includes(d.id)), d.id).toBe(true);
      expect(d.alternatives.length, d.id).toBeGreaterThanOrEqual(2);
      for (const ref of d.references) expect(read(ref.file), `${d.id}: ${ref.file}`).toContain(ref.needle);
    }
  });
});

const PB = "PB_PROJETO_BASICO_ENGENHARIA";
describe("Projeto Básico (engenharia) × natureza do objeto", () => {
  const versions = ["1.0.0-draft", "1.0.0-draft.dr01"].map((v) => getModelPackageVersion(PB, v)!);

  it("a regra existe na base e na DR01 (herdada) e NÃO altera a identidade pinada da candidata", () => {
    for (const p of versions) {
      expect(p.rules.rules.map((r) => r.id)).toEqual(["R_PB_ENGENHARIA_NAO_APLICA_A_BENS_E_SERVICOS"]);
      expect(p.rules.catalogVersion).toBe(p.catalog.version);
    }
    expect(row(PB, "1.0.0-draft").semanticHash).toBe("e975453883fb1a0800ab0723a89023c76ae8625946fd333fe574c541f3d3cea7");
    expect(row(PB, "1.0.0-draft.dr01").semanticHash).toBe("d13577ddf2f496bf70c4f308bb67ba99e1f69e3636076138d4e74743027d1a73");
  });

  it("bens e serviços que não são de engenharia ⇒ composição recusada com explicação", () => {
    for (const p of versions) for (const nature of ["bem comum", "bem especial", "serviço comum", "serviço comum de natureza continuada", "serviço especial"]) {
      const r = composeSynthetic(p, { "processo.naturezaObjeto": nature });
      expect(codes(r), nature).toContain("MODEL_RULE_VIOLATED");
      expect(JSON.stringify(r)).toMatch(/obras e serviços de engenharia e não se aplica/);
    }
  });

  it("obra e serviços de engenharia ⇒ compõe; natureza ausente ⇒ lacuna explícita na minuta e exigida na emissão, nunca presumida", () => {
    for (const p of versions) {
      for (const nature of ["obra", "serviço comum de engenharia", "serviço especial de engenharia"]) expect(codes(composeSynthetic(p, { "processo.naturezaObjeto": nature })), nature).toEqual([]);
      const absent = composeSynthetic(p, { "processo.naturezaObjeto": undefined });
      expect(absent.ok).toBe(false);
      expect(JSON.stringify(absent)).toMatch(/naturezaObjeto/);
      const draft = composeSynthetic(p, { "processo.naturezaObjeto": undefined }, "PROGRESSIVE");
      expect(codes(draft)).toEqual([]);
      expect(draft.ok && draft.value.content.text).toMatch(/\[REVISAR: Natureza do objeto/);
      expect(codes(composeSynthetic(p, { "processo.naturezaObjeto": "bem comum" }, "PROGRESSIVE"))).toContain("MODEL_RULE_VIOLATED");
    }
  });

  it("todo valor do enum do catálogo está coberto pela regra ou é de engenharia (valor novo exige decisão consciente)", () => {
    const natureza = versions[0].catalog.vars.find((v) => v.name === "processo.naturezaObjeto") as unknown as Record<string, any>;
    const refused = (versions[0].rules.rules[0] as unknown as { when: { values: string[] } }).when.values;
    const allowed = ["obra", "serviço comum de engenharia", "serviço especial de engenharia"];
    const values: string[] = natureza.enumValues;
    expect([...values].sort()).toEqual([...refused, ...allowed].sort());
  });
});

describe("limites conhecidos do portfólio (caracterização; mudar exige atualizar a matriz e a decisão correspondente)", () => {
  const CONCORRENCIAS = ["EDITAL_CONCORRENCIA_ELETRONICA_BLL", "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", "EDITAL_CONCORRENCIA_PRESENCIAL"];
  const scenario = (p: ModelPackage, o: Scenario): Scenario => {
    const known = new Set(p.catalog.vars.map((v) => v.name));
    const base: Scenario = {
      "decisao.consorcio": "veda", "decisao.formaJulgamento": "item", "decisao.inversaoFases": false, "decisao.recursosUniao": false, "decisao.protocoloAntecipado": false,
      "controle.dataDivulgacaoPrevista": "2026-11-01", "processo.dataFimRecebimentoPropostas": "2026-11-19", "processo.dataAbertura": "2026-11-20",
      "habilitacao.percentualGarantiaProposta": 1,
    };
    return Object.fromEntries(Object.entries({ ...base, ...o }).filter(([k]) => known.has(k)));
  };

  it("PORT-04: as três Concorrências citam só o Termo de Referência no Anexo I, inclusive quando o documento de definição é o Projeto Básico", () => {
    for (const k of CONCORRENCIAS) {
      expect(row(k, "1.0.1-draft.dr01")).toMatchObject({ blockDocRefs: ["TR"], technicalStatus: "BASE_PRESERVADA" });
      expect(row(k, "1.0.1-draft.dr01").gaps).toContain("GAP-DOCREF-CONDICIONAL");   // o defeito continua registrado onde ele está
      expect(row(k, "1.0.1-draft.dr01").decisions).toContain("PORT-04");
      const fixed = row(k, "1.0.1-draft.dr01.port04");
      expect(fixed).toMatchObject({ technicalStatus: "PRONTO_PARA_REVISAO", gaps: [] });
      expect([...fixed.blockDocRefs].sort()).toEqual(["PROJETO_BASICO", "TR"]);
      expect(fixed.decisions).toContain("PORT-04-REV");
      expect(fixed.decisions).not.toContain("PORT-04");
      const p = getModelPackageVersion(k, "1.0.1-draft.dr01")!;
      const obra = composeSynthetic(p, scenario(p, { "processo.naturezaObjeto": "obra", "controle.documentoDefinicaoObjeto": "Projeto Básico" }));
      expect(codes(obra), k).toEqual([]);   // compõe, mas o anexo continua sendo o TR: limite registrado, nunca apresentado como pronto para obra
      const text = obra.ok ? obra.value.content.text : "";
      expect(text, k).toMatch(/^## ANEXO I — TERMO DE REFERÊNCIA$/m);
      expect(text, k).toContain("o objeto é definido pelo projeto básico e pelos demais elementos técnicos que o integram (Anexo I)");
    }
  });

  it("PORT-02: nenhum edital de Pregão declara a natureza do objeto no catálogo (sem autoridade para recusar obra por regra)", () => {
    const declares = (r: { modelKey: string; sourceLogicalVersion: string }) => getModelPackageVersion(r.modelKey, r.sourceLogicalVersion)!.catalog.vars.some((v) => v.name === "processo.naturezaObjeto");
    const pregoes = m.rows.filter((r) => r.family === "EDITAL_PREGAO");
    expect(pregoes.length).toBe(10); // 7 + as 3 propostas com a cláusula de MEI
    expect(pregoes.filter(declares)).toEqual([]);
    expect(m.rows.filter((r) => r.family === "EDITAL_CONCORRENCIA").every(declares)).toBe(true);
  });

  it("item 14.1: as candidatas de edital compõem COM e SEM inversão de fases (a remissão tem alvo nos dois ramos)", () => {
    for (const r of m.rows.filter((x) => x.documentKind === "edital" && (x.distributed || x.sourceLogicalVersion.endsWith(".dr01")))) {
      const p = getModelPackageVersion(r.modelKey, r.sourceLogicalVersion)!;
      for (const inv of [false, true]) {
        const res = composeSynthetic(p, scenario(p, { "processo.naturezaObjeto": "bem especial", "controle.documentoDefinicaoObjeto": "Termo de Referência", "decisao.inversaoFases": inv }));
        expect(codes(res), `${r.modelKey} inversão=${inv}`).toEqual([]);
      }
    }
  });
});
