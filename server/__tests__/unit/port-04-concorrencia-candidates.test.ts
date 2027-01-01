/**
 * PORT-04 — três revisões candidatas das Concorrências: Anexo I = Termo de Referência OU Projeto Básico.
 * Composição pura, órgão sintético, sem banco, rede ou IA. Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. Nada aqui é revisão jurídica.
 */
import { describe, expect, it } from "vitest";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { validateTemplateAst2, type DocRefKind2 } from "../../domain/institutionalTemplates/ast2";
import { CANDIDATE_REGISTRATION_ALLOWLIST } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { applyPatchSet, documentalDiff, type CandidatePatch, type PatchSet } from "../../domain/institutionalTemplates/candidateDerivation";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { effectiveLegalReviewStatus } from "../../domain/institutionalTemplates/legalReviewStatus";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";
import { distributablePackages, getModelPackageVersion, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { derivePort04Candidates, PORT_04_BASE_VERSION, PORT_04_MODEL_KEYS, PORT_04_PATCHES, PORT_04_SUFFIX, port04PatchSet } from "../../services/institutionalTemplates/port04ConcorrenciaCandidates";
import { composeSynthetic } from "../helpers/docReadiness01Harness";
import type { Scenario } from "../helpers/institutionalTemplatesBllHarness";

const VERSION = `${PORT_04_BASE_VERSION}${PORT_04_SUFFIX}`;
const baseOf = (k: string): ModelPackage => getModelPackageVersion(k, PORT_04_BASE_VERSION)!;
const next = (k: string): ModelPackage => getModelPackageVersion(k, VERSION)!;
const hashOf = (p: ModelPackage) => revisionSemanticHash({ ast: p.ast as TemplateAST2, variableCatalogVersion: p.catalog.version });

/** Pinos dourados [DR01 anterior, PORT-04]. Alterar exige nova revisão candidata. */
const GOLDEN: Readonly<Record<string, readonly [string, string]>> = {
  EDITAL_CONCORRENCIA_ELETRONICA_BLL: ["912e7e5536d2b2052c10aa87fe32b59aa2a3e38c72b598a33105024193b6113d", "72ea40cf0642a8d8d7fce367c8e73925f8322e7c60fe468f2cc05881571d03dd"],
  EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV: ["fde45d72523cd37ddb8f3d3dcfcdcdb8c77e694a75be1a5279c84d9becea0236", "9b6bc76eea5d3de8d494e01bd18e4822ed65b211461025f5a1104cb71ffced5c"],
  EDITAL_CONCORRENCIA_PRESENCIAL: ["35024301691487f3538e96a74248d693248541aad6985ac5dd4cff617b4225ce", "b3f59c22c548ba69de5fb736c75d6ee322a6b0f2947dcf5e6647389c43f6d095"],
};

const scenario = (p: ModelPackage, nature: string | undefined, document: string | undefined): Scenario => {
  const known = new Set(p.catalog.vars.map((v) => v.name));
  const all: Scenario = {
    "decisao.consorcio": "veda", "decisao.formaJulgamento": "item", "decisao.inversaoFases": false, "decisao.recursosUniao": false, "decisao.protocoloAntecipado": false,
    "controle.dataDivulgacaoPrevista": "2026-11-01", "processo.dataFimRecebimentoPropostas": "2026-11-19", "processo.dataAbertura": "2026-11-20", "habilitacao.percentualGarantiaProposta": 1,
    "processo.naturezaObjeto": nature, "controle.documentoDefinicaoObjeto": document,
  };
  return Object.fromEntries(Object.entries(all).filter(([k]) => known.has(k)));
};
const TR = "Termo de Referência", PB = "Projeto Básico";
const compose = (p: ModelPackage, nature: string | undefined, document: string | undefined, kinds: readonly DocRefKind2[], mode?: "PROGRESSIVE") => composeSynthetic(p, scenario(p, nature, document), mode, kinds);
const ok = (r: ReturnType<typeof composeSynthetic>) => { if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800)); return r.value; };
const codes = (r: ReturnType<typeof composeSynthetic>) => (r.ok ? [] : r.issues.map((i) => i.code));
/** Trecho do Anexo I no texto composto. */
const annexOne = (text: string) => text.slice(text.indexOf("## ANEXO I — ")).split(/\n## ANEXO II — /)[0];
/** Números de item e de anexo, na ordem em que aparecem. */
const numbering = (text: string) => [...text.matchAll(/^(?:#+ )?((?:ANEXO [IVX]+)|(?:\d+(?:\.\d+)+\.?))/gm)].map((m) => m[1]);

describe.each(PORT_04_MODEL_KEYS)("PORT-04 · %s", (key) => {
  it("deriva da DR01 exata: base intacta, hash fixado, só o declarado muda; regras e variáveis idênticas", () => {
    const [before, after] = GOLDEN[key];
    expect(hashOf(baseOf(key))).toBe(before);
    expect(hashOf(next(key))).toBe(after);
    expect(next(key).provenance).toMatchObject({ derivedFrom: { sourceLogicalVersion: PORT_04_BASE_VERSION } });
    expect(next(key).catalog.vars).toEqual(baseOf(key).catalog.vars);
    expect(next(key).rules.rules).toEqual(baseOf(key).rules.rules);
    // Publicável: a versão do catálogo cabe na coluna (64) e toda condição nova está declarada no mapeamento (exigência da prontidão).
    expect(next(key).catalog.version.length).toBeLessThanOrEqual(64);
    expect(Object.keys(next(key).mapping.conditions)).toEqual(expect.arrayContaining([...Object.keys(baseOf(key).mapping.conditions), "SE_TERMO_DE_REFERENCIA", "SE_PROJETO_BASICO"]));
    expect(next(key).provenance.sourceSha256).toBe(baseOf(key).provenance.sourceSha256);
    expect(validateTemplateAst2(next(key).ast, next(key).catalog).ok).toBe(true);
    expect(documentalDiff(port04PatchSet(baseOf(key)))).toHaveLength(PORT_04_PATCHES.flatMap((p) => p.ops).length);
  });

  it("continua candidata: revisão jurídica pendente, sem registro, adoção ou distribuição", () => {
    const p = next(key);
    expect(p.candidate).toBe(true);
    expect(effectiveLegalReviewStatus(p.legalReview)).toBe("PENDENTE_REVISAO_JURIDICA");
    const same = (x: { modelKey: string; sourceLogicalVersion: string }) => x.modelKey === key && x.sourceLogicalVersion === VERSION;
    expect(CANDIDATE_REGISTRATION_ALLOWLIST.some(same)).toBe(false);
    expect(PLATFORM_DISTRIBUTION_PINS.some((x) => x.modelKey === key)).toBe(false);
    expect([...adoptablePackages(), ...distributablePackages()].some((x) => x.modelKey === key)).toBe(false);
  });

  it("obra com Projeto Básico: título, referência, menções e item 1.1.1 concordam; compõe sem TR", () => {
    const r = ok(compose(next(key), "obra", PB, ["PROJETO_BASICO"]));
    const text = r.content.text;
    expect(text).toMatch(/^## ANEXO I — PROJETO BÁSICO$/m);
    expect(annexOne(text)).toContain("Documento sintético PROJETO_BASICO");
    expect(text).toContain("estabelecidos no Projeto Básico (Anexo I)");
    expect(text).toMatch(/Anexo I — Projeto Básico;/);
    expect(text).toContain("o objeto é definido pelo Projeto Básico e pelos demais elementos técnicos que o integram (Anexo I)");
    expect(text).not.toMatch(/Termo de Referência \(Anexo I\b|ANEXO I — TERMO|Anexo I — Termo/);
    expect(r.manifest.officialDocRefs.map((x) => [x.role, x.order])).toEqual([["projeto-basico", 2]]);
  });

  it.each(["bem especial", "serviço especial"])("%s com Termo de Referência: compõe sem Projeto Básico e sem citá-lo como Anexo I", (nature) => {
    const r = ok(compose(next(key), nature, TR, ["TR"]));
    const text = r.content.text;
    expect(text).toMatch(/^## ANEXO I — TERMO DE REFERÊNCIA$/m);
    expect(annexOne(text)).toContain("Documento sintético TR");
    expect(text).toContain("estabelecidos no Termo de Referência (Anexo I)");
    expect(text).not.toMatch(/Projeto Básico \(Anexo|ANEXO I — PROJETO|o objeto é definido pelo Projeto Básico/);
    expect(r.manifest.officialDocRefs.map((x) => [x.role, x.order])).toEqual([["termo-referencia", 1]]);
  });

  it("texto e numeração do ramo TR são os da DR01; no ramo Projeto Básico a numeração é a que a DR01 já tinha para obra", () => {
    const trBefore = ok(compose(baseOf(key), "bem especial", TR, ["TR"])).content.text;
    const trAfter = ok(compose(next(key), "bem especial", TR, ["TR"])).content.text;
    expect(trAfter).toBe(trBefore);
    const pbBefore = ok(compose(baseOf(key), "obra", PB, ["TR"])).content.text;
    const pbAfter = ok(compose(next(key), "obra", PB, ["PROJETO_BASICO"])).content.text;
    expect(numbering(pbAfter)).toEqual(numbering(pbBefore));
    expect(numbering(pbAfter).length).toBeGreaterThan(50);
  });

  it("documento do outro ramo informado a mais não entra no texto, na referência nem no hash", () => {
    const only = ok(compose(next(key), "obra", PB, ["PROJETO_BASICO"]));
    const both = ok(compose(next(key), "obra", PB, ["PROJETO_BASICO", "TR"]));
    expect(both.content.text).toBe(only.content.text);
    expect(both.manifest).toEqual(only.manifest);
  });

  it("serviço especial de engenharia compõe com Projeto Básico e é recusado com TR; obra com TR é recusada", () => {
    expect(codes(compose(next(key), "serviço especial de engenharia", PB, ["PROJETO_BASICO"]))).toEqual([]);
    expect(codes(compose(next(key), "serviço especial de engenharia", TR, ["TR"]))).toContain("MODEL_RULE_VIOLATED");
    expect(codes(compose(next(key), "obra", TR, ["TR"]))).toContain("MODEL_RULE_VIOLATED");
  });

  it("guardas mantidas: serviço comum de engenharia com TR segue indisponível; objeto comum e especial sem engenharia com Projeto Básico, recusados", () => {
    expect(codes(compose(next(key), "serviço comum de engenharia", TR, ["TR"]))).toContain("RULE_VALIDATION_UNAVAILABLE");
    expect(codes(compose(next(key), "serviço comum de engenharia", PB, ["PROJETO_BASICO"]))).toEqual([]);
    expect(codes(compose(next(key), "bem comum", TR, ["TR"]))).toContain("MODEL_RULE_VIOLATED");
    expect(codes(compose(next(key), "bem especial", PB, ["PROJETO_BASICO"]))).toContain("MODEL_RULE_VIOLATED");
  });

  it("sem o documento: emissão (modo estrito) recusa; decisão não registrada vira marcador e não escolhe documento", () => {
    expect(codes(compose(next(key), "obra", PB, ["TR"]))).not.toEqual([]);
    const pending = ok(compose(next(key), undefined, undefined, ["TR", "PROJETO_BASICO"], "PROGRESSIVE"));
    expect(pending.manifest.officialDocRefs).toEqual([]);
    expect(annexOne(pending.content.text)).toContain("[REVISAR:");
    expect(pending.content.text).not.toMatch(/ANEXO I — (TERMO DE REFERÊNCIA|PROJETO BÁSICO)$/m);
  });
});

describe("derivação fail-closed", () => {
  const base = baseOf("EDITAL_CONCORRENCIA_PRESENCIAL");
  const apply = (patch: CandidatePatch, over: Partial<PatchSet> = {}) =>
    applyPatchSet({ ast: base.ast as TemplateAST2, catalog: base.catalog, mapping: base.mapping } as never, { ...port04PatchSet(base), ...over, patches: [patch] } as never);
  const [annexPatch, , clausePatch] = PORT_04_PATCHES;
  const withOp = (p: CandidatePatch, i: number, change: object): CandidatePatch => ({ ...p, ops: [{ ...p.ops[i], ...change } as never] });

  it("anexo inexistente, título anterior divergente ou troca inócua ⇒ recusa", () => {
    expect(() => unwrap(apply(annexPatch))).not.toThrow();
    for (const change of [{ annexId: "anexo-inexistente" }, { titleBefore: "OUTRO TÍTULO" }]) expect(() => unwrap(apply(withOp(annexPatch, 0, change)))).toThrow();
    const annex = (annexPatch.ops[0] as unknown as { annexId: string });
    const current = findAnnex(base.ast, annex.annexId);
    expect(() => unwrap(apply(withOp(annexPatch, 0, { title: current.title, children: current.children })))).toThrow(/inócuo/);
  });

  it("condição anterior divergente, igual à nova, ou trecho ausente ⇒ recusa", () => {
    expect(() => unwrap(apply(withOp(clausePatch, 0, {})))).not.toThrow();
    const op = clausePatch.ops[0] as unknown as { before: unknown; after: unknown };
    for (const change of [{ before: op.after }, { after: op.before }, { flatText: "trecho que não existe" }]) expect(() => unwrap(apply(withOp(clausePatch, 0, change)))).toThrow();
  });

  it("sem a DR01 exata no registro, nada é derivado", () => {
    expect(() => derivePort04Candidates([])).toThrow(/pacote-base ausente/);
  });
});

function unwrap(r: unknown): unknown {
  if (r && typeof r === "object" && "ok" in r && !(r as { ok: boolean }).ok) throw new Error(JSON.stringify(r));
  return r;
}
function findAnnex(ast: unknown, id: string): { title: unknown; children: unknown } {
  let hit: { title: unknown; children: unknown } | null = null;
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (o.t === "annex" && o.id === id) hit = o as never;
    Object.values(o).forEach(walk);
  };
  walk(ast);
  return hit!;
}
