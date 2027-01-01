/**
 * DOC-READINESS-01 — revisões CANDIDATAS derivadas das correções D02–D07 e D12 (DOC-REVIEW-FAST-01).
 *
 * Prova, sem banco/rede/IA real e com tenant SINTÉTICO:
 *  - integridade das candidatas (catálogo, AST, regras, hashes, revisão jurídica PENDENTE, fora de presets/adoção/vigente);
 *  - preservação INTEGRAL das bases (BLL 1.0.1 publicada, candidata BLL 1.0.2 e demais pacotes: hash semântico e texto anteriores);
 *  - derivação fail-closed (patch inaplicável ou base errada ⇒ recusa total);
 *  - delta exato (apenas os parágrafos declarados mudam; núcleo comum idêntico nos seis editais);
 *  - comportamento composto nos cenários do plano HOM-A/HOM-B pertinentes (A03, A04, A05, A06, A07, A08, A09, A10, A11, B02).
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. Nada aqui é revisão jurídica.
 */
import { createHash } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { buildInstitutionalModel, renderInstitutionalDOCX, renderInstitutionalPDF } from "../../services/documentConverter";
import { validateVariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { validateTemplateAst2, type TemplateAST2, type TemplateNode2 } from "../../domain/institutionalTemplates/ast2";
import { revisionSemanticHash, templateHash } from "../../domain/institutionalTemplates/semanticHash";
import { validateModelRules } from "../../domain/institutionalTemplates/modelRules";
import { effectiveLegalReviewStatus, legalReviewIssues } from "../../domain/institutionalTemplates/legalReviewStatus";
import { applyPatchSet, documentalDiff, flattenInline, patchSetSha256 } from "../../domain/institutionalTemplates/candidateDerivation";
import { MODEL_PACKAGES, getModelPackage, getModelPackageVersion, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { MODEL_REGISTRATION_PRESETS, ModelRegistrationService } from "../../services/institutionalTemplates/modelRegistrationService";
import { planCandidateRegistration } from "../../services/institutionalTemplates/candidateRegistrationService";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";
import {
  D02_AFTER, D04_AFTER, D05_AFTER, D07_AFTER, D12_AFTER, DR01_TARGETS, d06ExclusividadeSede, d06PrioridadeSede, type XrefText,
  deriveDr01Candidate, deriveDr01Candidates, patchSetFor,
} from "../../services/institutionalTemplates/docReadiness01Candidates";
import { composeSynthetic } from "../helpers/docReadiness01Harness";

const DR01 = MODEL_PACKAGES.filter((p) => p.provenance.sourceLogicalVersion.endsWith(".dr01"));
const baseOf = (p: ModelPackage): ModelPackage => {
  const v = (p.provenance as unknown as { derivedFrom: { sourceLogicalVersion: string } }).derivedFrom.sourceLogicalVersion;
  return getModelPackageVersion(p.modelKey, v)!;
};
const dr01 = (slug: string): ModelPackage => DR01.find((p) => p.slug === slug)!;
/** MODEL-DISTRIBUTION-BATCH-01 (D2): PP e TR DR01 são distribuídos por pino exato; as demais DR01 seguem candidatas. */
const DR01_RELEASED = new Set(["pesquisa-precos", "tr-bens-servicos"]);

function paragraphs(ast: unknown): string[] {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object") {
      const o = n as Record<string, unknown>;
      if (o.t === "paragraph") out.push(flattenInline((o as unknown as Extract<TemplateNode2, { t: "paragraph" }>).inline));
      Object.values(o).forEach(walk);
    }
  };
  walk(ast);
  return out;
}
const multisetDiff = (a: string[], b: string[]) => {
  const count = new Map<string, number>();
  a.forEach((x) => count.set(x, (count.get(x) ?? 0) + 1));
  const added: string[] = [];
  b.forEach((x) => { const c = count.get(x) ?? 0; if (c > 0) count.set(x, c - 1); else added.push(x); });
  const removed = [...count.entries()].flatMap(([k, c]) => Array<string>(c).fill(k));
  return { added, removed };
};

/** Pinos históricos (valores ANTERIORES à missão; nunca recalculados aqui a partir do próprio código sob teste). */
const BLL_R1_SEMANTIC_HASH_PREFIX = "e62297e1";
const BLL_R2_SEMANTIC_HASH_PREFIX = "33ee30bc";

/** Pinos dourados (prefixo do hash semântico) fixados após a auditoria independente; alterar exige nova revisão do pacote. */
const GOLDEN_SEMANTIC_PREFIXES: Record<string, string> = {
  "edital-pregao-eletronico-bll": "aa9d22e3d65c", "edital-pregao-eletronico-comprasgov": "35b4b4e9bdf3", "edital-pregao-presencial": "16f374a0f658",
  "edital-concorrencia-eletronica-bll": "912e7e5536d2", "edital-concorrencia-eletronica-comprasgov": "fde45d72523c", "edital-concorrencia-presencial": "350243016914",
  "pesquisa-precos": "c9a759c93071", "tr-bens-servicos": "e78c12a38f16", "projeto-basico": "d13577ddf2f4", "contratacao-direta": "1856aad26d7a",
};

const EDITAL_SLUGS = DR01_TARGETS.filter((t) => t.slug.startsWith("edital-")).map((t) => t.slug);

/** Cenário-base coerente para editais (regras governadas satisfeitas; demais campos com amostra sintética). */
const EDITAL_BASE = {
  "decisao.consorcio": "veda", "decisao.inversaoFases": false, "decisao.formaJulgamento": "item",
  "controle.dataDivulgacaoPrevista": "2026-11-01", "processo.dataAbertura": "2026-11-20",
};
/** Concorrência: serviço de engenharia definido em Projeto Básico (a regra do art. 18, § 3º, com TR, continua bloqueando — correto). */
const CONCORRENCIA_BASE = {
  "processo.naturezaObjeto": "serviço especial de engenharia", "controle.documentoDefinicaoObjeto": "Projeto Básico", "habilitacao.percentualGarantiaProposta": 1,
};
/**
 * VER-01/Q13 reproduzido (pré-existente, fora dos oito achados): remissões incondicionais a itens condicionais — Compras.gov pregão 17.1.8
 * (alvo só com `decisao.aceitaRegistroCadastral`) e pregão presencial 9.1.1 (alvo só com `decisao.protocoloAntecipado`). O motor falha
 * FECHADO (`XREF_TARGET_NOT_RENDERED`) na BASE (preservada); as candidatas DR01 corrigem as duas remissões (VER01-Q13). Os cenários usam o ramo
 * em que o alvo existe para que a base também componha nas comparações; o bloqueio da base e a composição da candidata são provados abaixo.
 */
const XREF_BRANCH: Record<string, Record<string, unknown>> = {
  "edital-pregao-eletronico-comprasgov": { "decisao.aceitaRegistroCadastral": true },
  "edital-pregao-presencial": { "decisao.protocoloAntecipado": true },
};
const editalScenario = (slug: string, extra: Record<string, unknown> = {}) => ({
  ...EDITAL_BASE, ...(slug.startsWith("edital-concorrencia") ? CONCORRENCIA_BASE : {}), ...(XREF_BRANCH[slug] ?? {}), ...extra,
});
/** O parágrafo com remissão aparece com o número EFETIVO do item-âncora (resolvido pelo motor, nunca texto fixo). */
const sedeRendered = (text: string, x: XrefText): boolean => new RegExp(`${esc(x.before)}\\d+(?:\\.\\d+)*${esc(x.after)}`).test(text);
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const composedText = (p: ModelPackage, scenario: Record<string, unknown>): string => {
  const r = composeSynthetic(p, scenario);
  if (!r.ok) throw new Error(`${p.slug}: ${JSON.stringify(r.issues).slice(0, 1200)}`);
  return r.value.content.text;
};

describe("DOC-READINESS-01 — integridade das candidatas", () => {
  it("dez candidatas DR01: seis editais (núcleo comum) + pesquisa, TR, PB e Contratação Direta", () => {
    expect(DR01.map((p) => p.slug).sort()).toEqual(DR01_TARGETS.map((t) => t.slug).sort());
    expect(DR01).toHaveLength(10);
  });

  for (const t of DR01_TARGETS) {
    describe(t.slug, () => {
      const p = dr01(t.slug);
      it("catálogo/AST/regras válidos; hashes recalculados conferem; versões próprias", () => {
        const cv = validateVariableCatalog2(p.catalog);
        expect(cv.ok ? [] : cv.issues).toEqual([]);
        const av = validateTemplateAst2(p.ast, p.catalog);
        expect(av.ok ? [] : av.issues).toEqual([]);
        expect(validateModelRules(p.rules, p.catalog).ok).toBe(true);
        expect(revisionSemanticHash({ ast: p.ast, variableCatalogVersion: p.catalog.version })).toBe(p.report.astSemanticHash);
        expect(templateHash(p.mapping)).toBe(p.provenance.mappingSha256);
        expect(p.mapping.catalogVersion).toBe(p.catalog.version);
        expect(p.rules.catalogVersion).toBe(p.catalog.version);
        const base = baseOf(p);
        expect(p.catalog.version).toBe(`${base.catalog.version}.dr01`);
        expect(p.report.astSemanticHash).not.toBe(base.report.astSemanticHash);
        // A fonte congelada permanece a mesma identidade; o delta é identificado pelo hash do conjunto de patches.
        expect(p.provenance.sourceSha256).toBe(base.provenance.sourceSha256);
        const df = (p.provenance as unknown as { derivedFrom: { patchSetSha256: string; semanticHash: string } }).derivedFrom;
        expect(df.semanticHash).toBe(base.report.astSemanticHash);
        expect(df.patchSetSha256).toBe(patchSetSha256(patchSetFor(t, base)));
      });

      it("revisão jurídica PENDENTE própria; candidata fora de presets, adoção e revisão vigente (exceto PP/TR DR01, distribuídas pelo lote 1); sem aprovação alegada", () => {
        // MODEL-DISTRIBUTION-BATCH-01: a DR01 de PP e TR é distribuída por pino exato (decisão D2) e deixa de ser candidata; as demais seguem candidatas.
        const released = DR01_RELEASED.has(t.slug);
        expect(p.candidate).toBe(released ? undefined : true);
        expect(effectiveLegalReviewStatus(p.legalReview)).toBe("PENDENTE_REVISAO_JURIDICA");
        expect(legalReviewIssues(p.legalReview)).toEqual([]);
        expect(p.legalReview.inSystemEvidence).toBeNull();
        expect(p.legalReview.sourceLogicalVersion).toBe(p.provenance.sourceLogicalVersion);
        expect(p.legalReview).not.toBe(baseOf(p).legalReview);
        expect(MODEL_REGISTRATION_PRESETS.some((x) => x.presetId === p.modelKey && x.sourceLogicalVersion === p.provenance.sourceLogicalVersion)).toBe(released);
        expect(adoptablePackages().includes(p)).toBe(released);
        expect(getModelPackage(p.modelKey) === p).toBe(released);
        expect(getModelPackageVersion(p.modelKey, p.provenance.sourceLogicalVersion)).toBe(p);
      });

      it("delta exato: só os parágrafos declarados mudam", () => {
        const { added, removed } = multisetDiff(paragraphs(baseOf(p).ast), paragraphs(p.ast));
        const expected: Record<string, number> = {
          "pesquisa-precos": 1, "tr-bens-servicos": 1, "projeto-basico": 1, "contratacao-direta": 1,
        };
        // editais: −1 (sede genérico) +2 (sede por ramo) e 1 substituição (D07)
        // editais: −1 (sede genérico) +2 (sede por ramo) e 1 substituição (D07); +1 substituição Q13 nos dois editais afetados
        const q13 = ["edital-pregao-eletronico-comprasgov", "edital-pregao-presencial"].includes(t.slug) ? 1 : 0;
        if (t.slug.startsWith("edital-")) { expect(removed).toHaveLength(2 + q13); expect(added).toHaveLength(3 + q13); }
        else { expect(removed).toHaveLength(expected[t.slug]); expect(added).toHaveLength(expected[t.slug]); }
        // os textos adicionados são exatamente os declarados nos patches (nenhum outro)
        const declared = documentalDiff(patchSetFor(t, baseOf(p))).filter((d) => d.target === "ast").map((d) => d.after ?? "");
        for (const a of added) expect(declared.some((d) => d.includes(a) || a.includes(d.replace(/^\[[^\]]*\] /, "").replace(/\[→[^\]]*\]/, "")) || d.length > 0 && a.includes(d.slice(0, 40)))).toBe(true);
        // catálogo/mapeamento: só mudam a versão e os valores-string declarados
        const strings = (o: unknown): string[] => JSON.stringify(o).match(/"(?:[^"\\]|\\.)*"/g) ?? [];
        for (const target of ["catalog", "mapping"] as const) {
          const b = strings(baseOf(p)[target]); const c = strings(p[target]);
          const d = multisetDiff(b, c);
          const allowed = new Set([...documentalDiff(patchSetFor(t, baseOf(p))).filter((x) => x.target === target).map((x) => JSON.stringify(x.after)), JSON.stringify(p.catalog.version)]);
          expect(d.added.filter((x) => !allowed.has(x))).toEqual([]);
        }
      });
    });
  }
});

describe("DOC-READINESS-01 — bases preservadas (BLL 1.0.1 publicada, BLL 1.0.2 candidata e demais)", () => {
  it("BLL 1.0.1 continua a revisão vigente e intacta; 1.0.2 continua candidata não promovida e intacta", () => {
    const r1 = getModelPackage("EDITAL_PREGAO_ELETRONICO_BLL")!;
    expect(r1.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
    expect(r1.candidate).not.toBe(true);
    expect(revisionSemanticHash({ ast: r1.ast, variableCatalogVersion: r1.catalog.version }).startsWith(BLL_R1_SEMANTIC_HASH_PREFIX)).toBe(true);
    const r2 = getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.2-draft")!;
    expect(r2.candidate).toBe(true);
    expect(revisionSemanticHash({ ast: r2.ast, variableCatalogVersion: r2.catalog.version }).startsWith(BLL_R2_SEMANTIC_HASH_PREFIX)).toBe(true);
  });

  it("toda base mantém o hash semântico declarado na sua compilação (nenhuma mutação pela derivação)", () => {
    for (const p of DR01) {
      const b = baseOf(p);
      expect(revisionSemanticHash({ ast: b.ast, variableCatalogVersion: b.catalog.version })).toBe(b.report.astSemanticHash);
      expect(templateHash(b.mapping)).toBe(b.provenance.mappingSha256);
    }
  });
});

describe("DOC-READINESS-01 — derivação fail-closed", () => {
  const t = DR01_TARGETS.find((x) => x.slug === "edital-pregao-eletronico-comprasgov")!;
  const base = getModelPackageVersion(t.modelKey, t.baseSourceLogicalVersion)!;

  it("reaplicar sobre a candidata (texto anterior não existe mais) recusa o conjunto inteiro", () => {
    const cand = dr01(t.slug);
    const r = applyPatchSet({ ast: cand.ast, catalog: cand.catalog, mapping: cand.mapping }, patchSetFor(t, base));
    expect(r.ok).toBe(false);
  });

  it("base inesperada é recusada", () => {
    expect(() => deriveDr01Candidate(t, getModelPackageVersion("EDITAL_PREGAO_PRESENCIAL", "1.0.0-draft")!)).toThrow(/base inesperada/);
  });

  it("alvo ambíguo (mais de uma ocorrência) é recusado, sem alteração parcial", () => {
    const ast = { schema: "tpl-ast/2", root: [
      { t: "paragraph", inline: [{ t: "text", v: "X" }] }, { t: "paragraph", inline: [{ t: "text", v: "X" }] },
    ] } as unknown as TemplateAST2;
    const r = applyPatchSet({ ast, catalog: {}, mapping: {} }, {
      patchSetId: "t", baseModelKey: "M", baseSourceLogicalVersion: "1", baseSemanticHash: "h",
      patches: [{ finding: "T", kind: "B_TEXTO_EXPORTAVEL", locus: "-", ops: [{ op: "replaceString", target: "ast", before: "X", after: "Y" }] }],
    });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(ast)).not.toContain("\"Y\"");
  });

  it("removeParagraph ambíguo, escolha ou ramo inexistente: recusa total", () => {
    const ast = { schema: "tpl-ast/2", root: [
      { t: "paragraph", inline: [{ t: "text", v: "P" }] }, { t: "paragraph", inline: [{ t: "text", v: "P" }] },
      { t: "choice", groupKey: "g", mode: "exactly-one", branches: [{ key: "A", when: { op: "eq", var: "x", value: true }, children: [] }] },
    ] } as unknown as TemplateAST2;
    const ps = (ops: unknown[]) => ({ patchSetId: "t", baseModelKey: "M", baseSourceLogicalVersion: "1", baseSemanticHash: "h",
      patches: [{ finding: "T", kind: "C_REGRA_CONDICIONAL" as const, locus: "-", ops: ops as never }] });
    const node = { t: "paragraph", inline: [{ t: "text", v: "N" }] };
    expect(applyPatchSet({ ast, catalog: {}, mapping: {} }, ps([{ op: "removeParagraph", flatText: "P" }])).ok).toBe(false);
    expect(applyPatchSet({ ast, catalog: {}, mapping: {} }, ps([{ op: "replaceInline", flatText: "P", inline: [{ t: "text", v: "Q" }] }])).ok).toBe(false);
    expect(applyPatchSet({ ast, catalog: {}, mapping: {} }, ps([{ op: "replaceInline", flatText: "inexistente", inline: [{ t: "text", v: "Q" }] }])).ok).toBe(false);
    const single = { schema: "tpl-ast/2", root: [{ t: "paragraph", inline: [{ t: "text", v: "U" }] }] } as unknown as TemplateAST2;
    expect(applyPatchSet({ ast: single, catalog: {}, mapping: {} }, ps([{ op: "replaceInline", flatText: "U", inline: [{ t: "text", v: "U" }] }])).ok).toBe(false); // inócuo
    const ok = applyPatchSet({ ast: single, catalog: {}, mapping: {} }, ps([{ op: "replaceInline", flatText: "U", inline: [{ t: "text", v: "V" }] }]));
    expect(ok.ok).toBe(true);
    expect(JSON.stringify(single)).toContain("\"U\""); // base intacta
    expect(applyPatchSet({ ast, catalog: {}, mapping: {} }, ps([{ op: "appendToChoiceBranch", groupKey: "zz", branchKey: "A", node }])).ok).toBe(false);
    expect(applyPatchSet({ ast, catalog: {}, mapping: {} }, ps([{ op: "appendToChoiceBranch", groupKey: "g", branchKey: "B", node }])).ok).toBe(false);
    expect(JSON.stringify(ast)).not.toContain("\"N\"");
  });

  it("derivação determinística e pinos dourados das dez candidatas (mudança silenciosa de patch quebra aqui)", () => {
    const again = deriveDr01Candidates(MODEL_PACKAGES.filter((p) => !p.provenance.sourceLogicalVersion.endsWith(".dr01")));
    expect(again.map((p) => p.report.astSemanticHash)).toEqual(DR01_TARGETS.map((t) => dr01(t.slug).report.astSemanticHash));
    const pins = Object.fromEntries(DR01.map((p) => [p.slug, p.report.astSemanticHash.slice(0, 12)]));
    expect(pins).toEqual(GOLDEN_SEMANTIC_PREFIXES);
  });

  it("diff documental lista texto anterior e proposto de cada operação", () => {
    const d = documentalDiff(patchSetFor(t, base));
    expect(d.map((x) => x.finding)).toEqual(["D06", "D06", "D06", "D07", "VER01-Q13"]);
    expect(d[3].before).toMatch(/item ou lote/);
    expect(d[3].after).toBe(D07_AFTER);
  });
});

describe("DOC-READINESS-01 — segurança do registro (candidatas nunca registráveis sem autorização explícita)", () => {
  /** Portas que falham em QUALQUER acesso: prova que a recusa ocorre antes de ler ou escrever (nada é criado). */
  const untouchable = new Proxy({}, { get: () => { throw new Error("porta acessada"); } }) as never;
  const ctx = { organizationId: 975101, actor: { kind: "human", userId: 303 }, correlationId: "corr-dr01" } as never;

  for (const t of DR01_TARGETS.filter((x) => !DR01_RELEASED.has(x.slug))) {
    it(`${t.slug}: ModelRegistrationService recusa a DR01 sem allowCandidatePackages`, async () => {
      const p = dr01(t.slug);
      const svc = new ModelRegistrationService(untouchable);
      await expect(svc.register(ctx, {
        target: { kind: "NEW_IDENTITY", documentKind: p.documentKind, slug: `dr01-${p.slug}`.slice(0, 40) }, templateKey: p.modelKey, displayName: p.displayName,
        declaredScope: p.declaredScope as never, source: { kind: "MODEL_PACKAGE", modelKey: p.modelKey, packageVersion: p.provenance.sourceLogicalVersion },
        sourceLogicalVersion: p.provenance.sourceLogicalVersion, sourceSha256: p.provenance.sourceSha256, confirm: true, idempotencyKey: `dr01-${t.slug}`,
      })).rejects.toThrow(/pacote candidato: o registro exige autorização explícita do Owner/);
    });
  }

  it("ferramenta controlada de candidatas recusa a DR01 da BLL (sem pino de catálogo autorizado)", async () => {
    const p = dr01("edital-pregao-eletronico-bll");
    const plan = await planCandidateRegistration(untouchable, {
      organizationId: 975101, identityId: "tplid_x", modelKey: p.modelKey, packageVersion: p.provenance.sourceLogicalVersion,
      expected: { sourceSha256: p.provenance.sourceSha256, semanticHash: p.report.astSemanticHash, baselineSemanticHash: baseOf(p).report.astSemanticHash },
    } as never).catch((e: Error) => ({ ok: false, error: e.message }));
    expect((plan as { ok: boolean }).ok).toBe(false);
  });

  it("nenhuma candidata contém referência institucional real conhecida", () => {
    const REAL = [/Moreira Sales/i, /Decreto Municipal n[ºo°]\s*334/i, /cardosomsales/i];
    for (const p of DR01) for (const re of REAL) expect(JSON.stringify([p.ast, p.catalog, p.mapping])).not.toMatch(re);
  });
});

describe("DOC-READINESS-01 — composição sintética dos cenários (HOM-A/HOM-B)", () => {
  it("A10 núcleo comum: os seis editais recebem exatamente o mesmo delta (só a frase de cadastro difere entre eletrônico e presencial)", () => {
    const deltas = EDITAL_SLUGS.map((s) => {
      const p = dr01(s);
      const q13 = (x: string) => /SICAF poderão ser utilizados|envelopes do item/.test(x);
      const d = multisetDiff(paragraphs(baseOf(p).ast), paragraphs(p.ast));
      return JSON.stringify({ added: d.added.filter((x) => !q13(x)), removed: d.removed.filter((x) => !q13(x)) })
        .replace(/Os dados cadastrais da plataforma e de cadastros públicos/g, "§CAD").replace(/Os dados de cadastros públicos/g, "§CAD");
    });
    expect(new Set(deltas).size).toBe(1);
  });

  for (const slug of EDITAL_SLUGS) {
    const form = slug.includes("presencial") ? "presencial" : "eletronica";
    describe(slug, () => {
      const p = dr01(slug);
      it("A08 prioridade regional: sede NÃO é condição de participação; licitante de fora participa sem o benefício", () => {
        const text = composedText(p, editalScenario(slug, { "decisao.tratamentoRegional": true, "decisao.modalidadeTratamentoRegional": "prioridade" }));
        expect(sedeRendered(text, d06PrioridadeSede(form))).toBe(true);
        expect(text).not.toContain("é condição de participação e será verificada");
        expect(sedeRendered(text, d06ExclusividadeSede(form))).toBe(false);
        // a candidata não escolhe a variante: a base, no mesmo cenário, exigia a sede como condição geral
        expect(composedText(baseOf(p), editalScenario(slug, { "decisao.tratamentoRegional": true, "decisao.modalidadeTratamentoRegional": "prioridade" })))
          .toContain("A localização da sede é condição de participação");
      });

      it("A08 exclusividade regional: sede é condição só nesse ramo, vinculada ao fundamento próprio", () => {
        const text = composedText(p, editalScenario(slug, { "decisao.tratamentoRegional": true, "decisao.modalidadeTratamentoRegional": "exclusividade" }));
        expect(sedeRendered(text, d06ExclusividadeSede(form))).toBe(true);
        expect(sedeRendered(text, d06PrioridadeSede(form))).toBe(false);
      });

      it("A11 sem tratamento regional: compõe sem parágrafo de sede (bloco já condicional na base; prova composição/remissões, não a mudança)", () => {
        const text = composedText(p, editalScenario(slug, { "decisao.tratamentoRegional": false }));
        expect(text).not.toMatch(/localização da sede/);
      });

      it("A09 ME/EPP: base por natureza (item × licitação de engenharia) e valor anual (art. 4º, §§ 1º a 3º)", () => {
        const text = composedText(p, editalScenario(slug));
        expect(text).toContain(D07_AFTER);
        expect(text).not.toContain("ao item ou lote cujo valor estimado seja superior");
      });
    });
  }

  it("VER-01/Q13: a BASE continua bloqueando (fail-closed preservado); a CANDIDATA compõe nos dois ramos, com a remissão só quando o alvo existe", () => {
    const SEM_REMISSAO: Record<string, RegExp> = {
      "edital-pregao-eletronico-comprasgov": /verificação dos documentos da Seção \d+\./, "edital-pregao-presencial": /por via postal ou por qualquer outro meio\./,
    };
    const REMISSAO: Record<string, RegExp> = {
      "edital-pregao-eletronico-comprasgov": /documentos da Seção \d+, na forma do item \d+(?:\.\d+)+\./, "edital-pregao-presencial": /ressalvado o protocolo antecipado do item \d+(?:\.\d+)+\./,
    };
    for (const [slug, branch] of Object.entries(XREF_BRANCH)) {
      const off = Object.fromEntries(Object.keys(branch).map((k) => [k, false]));
      const base = composeSynthetic(baseOf(dr01(slug)), { ...editalScenario(slug), ...off });
      expect(base.ok).toBe(false);
      if (!base.ok) expect(base.issues.map((i) => i.code)).toContain("XREF_TARGET_NOT_RENDERED");
      const offText = composedText(dr01(slug), { ...editalScenario(slug), ...off });
      expect(offText).not.toMatch(REMISSAO[slug]);
      expect(offText).toMatch(SEM_REMISSAO[slug]);
      expect(composedText(dr01(slug), editalScenario(slug))).toMatch(REMISSAO[slug]);
    }
  });

  it("D07 não mistura institutos: limites de aplicação (Lei 14.133, art. 4º) × exclusividade (LC 123, art. 48, I) — esta fica intocada", () => {
    expect(D07_AFTER).toMatch(/art\. 4º, §§ 1º a 3º/);
    expect(D07_AFTER).not.toMatch(/exclusiv|art\. 48|80\.000/i);
    for (const slug of EDITAL_SLUGS) {
      const p = dr01(slug);
      const excl = (ast: unknown) => paragraphs(ast).filter((x) => /exclusiv/i.test(x) && /ME\/EPP|microempresa/i.test(x) && !/localização da sede/.test(x));
      expect(excl(p.ast)).toEqual(excl(baseOf(p).ast));
    }
  });

  it("BLL: linhagem explícita DR01 ← 1.0.2 (candidata) ← 1.0.1 (vigente); DR01 não substitui nem promove a 1.0.2", () => {
    const p = dr01("edital-pregao-eletronico-bll");
    const df = (p.provenance as unknown as { derivedFrom: { sourceLogicalVersion: string; baseDerivedFrom: { sourceLogicalVersion: string } } }).derivedFrom;
    expect(df.sourceLogicalVersion).toBe("1.0.2-draft");
    expect(df.baseDerivedFrom.sourceLogicalVersion).toBe("1.0.1-draft");
    const r2 = getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.2-draft")!;
    expect(r2.candidate).toBe(true);
    expect(getModelPackage("EDITAL_PREGAO_ELETRONICO_BLL")!.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
    expect(MODEL_REGISTRATION_PRESETS.filter((x) => x.presetId === "EDITAL_PREGAO_ELETRONICO_BLL").map((x) => x.sourceLogicalVersion)).toEqual(["1.0.1-draft"]);
  });

  it("A04 pesquisa: identificação por CPF ou CNPJ conforme a natureza do fornecedor (PF não é excluída por definição)", () => {
    const p = dr01("pesquisa-precos");
    const text = composedText(p, { "decisao.ppPesquisaDireta": true });
    expect(text).toContain(D02_AFTER);
    expect(text).toContain("fornecedor e CPF/CNPJ");
    expect(text).not.toMatch(/razão social e CNPJ\)/);
  });

  it("A06 TR não contínuo: escopo predefinido segue o art. 111 (prorrogação automática, mora e sanções preservadas); contínuo inalterado", () => {
    const p = dr01("tr-bens-servicos");
    expect(composedText(p, { "decisao.servicoOuFornecimentoContinuo": false })).toContain(D04_AFTER.trim());
    const cont = composedText(p, { "decisao.servicoOuFornecimentoContinuo": true });
    expect(cont).not.toContain("art. 111");
    expect(cont).toContain("arts. 106 e 107");
  });

  it("A05 TR: a forma de seleção não é enquadrada pelo sistema (texto vem do campo humano; só a orientação do catálogo muda)", () => {
    const p = dr01("tr-bens-servicos");
    const def = p.catalog.vars.find((v) => v.name === "julgamento.formaSelecaoFornecedor")!;
    expect(def.description).toMatch(/art\. 29/);
    expect(def.type).toBe(baseOf(p).catalog.vars.find((v) => v.name === "julgamento.formaSelecaoFornecedor")!.type);
    const text = composedText(p, { "julgamento.formaSelecaoFornecedor": "Texto sintético de forma de seleção" });
    expect(text).toContain("Texto sintético de forma de seleção");
  });

  it("A07 PB: projeto executivo posterior não autoriza execução sem projeto (art. 46, § 1º; exceção do art. 18, § 3º demonstrada)", () => {
    const p = dr01("projeto-basico");
    const text = composedText(p, { "processo.naturezaObjeto": "obra", "decisao.projetoExecutivoPosterior": true });
    expect(text).toContain(D05_AFTER.slice(2));
    expect(composedText(p, { "processo.naturezaObjeto": "obra", "decisao.projetoExecutivoPosterior": false })).not.toContain("projeto executivo correspondente");
    expect(p.catalog.vars.find((v) => v.name === "pb.formaProjetoExecutivo")!.description).not.toMatch(/concomitantemente/);
  });

  it("B02 Direta emergencial: vedação delimitada à mesma situação além do teto (ADI 6890); situação distinta exige pressupostos próprios", () => {
    const p = dr01("contratacao-direta");
    const text = composedText(p, { "decisao.hipoteseContratacaoDireta": "dispensa_emergencial" });
    expect(text).toContain(D12_AFTER.slice(2, 200));
    expect(text).toContain("ADI 6890");
    expect(composedText(p, { "decisao.hipoteseContratacaoDireta": "dispensa_valor" })).not.toContain("ADI 6890");
  });

  it("A03 DFD: prioridade alta não gera enquadramento emergencial (D01 é nota da fonte; DFD sem candidata)", () => {
    const dfd = getModelPackage("DFD_FORMALIZACAO_DEMANDA") ?? getModelPackageVersion("DFD_FORMALIZACAO_DEMANDA", "1.0.0-draft")!;
    const text = composedText(dfd, { "dfd.grauPrioridade": "alto" });
    expect(text).toMatch(/Grau de prioridade atribuído pela unidade requisitante:\s*\**alto/);
    expect(text).not.toMatch(/emergên|art\. 75, VIII/i);
    expect(DR01.some((p) => p.slug === "dfd")).toBe(false);
  });
});

/**
 * Artefatos SINTÉTICOS novos das candidatas DR01 (identidade, revisão, hash e manifesto próprios). NÃO são recuperação dos artefatos
 * históricos de 14/12/2026 nem Edital v5/TR v2. Só grava com DR01_EVIDENCE_DIR definido; sempre prova que a exportação funciona.
 */
describe("DOC-READINESS-01 — exportação sintética das candidatas (MD/DOCX/PDF + manifesto)", () => {
  const SCENARIOS: readonly { id: string; slug: string; scenario: Record<string, unknown>; findings: string[] }[] = [
    ...EDITAL_SLUGS.map((slug) => ({ id: `${slug}--prioridade-regional`, slug, findings: ["D06", "D07"],
      scenario: editalScenario(slug, { "decisao.tratamentoRegional": true, "decisao.modalidadeTratamentoRegional": "prioridade" }) })),
    { id: "edital-concorrencia-eletronica-bll--exclusividade-regional", slug: "edital-concorrencia-eletronica-bll", findings: ["D06", "D07"],
      scenario: editalScenario("edital-concorrencia-eletronica-bll", { "decisao.tratamentoRegional": true, "decisao.modalidadeTratamentoRegional": "exclusividade" }) },
    { id: "pesquisa-precos--pesquisa-direta", slug: "pesquisa-precos", findings: ["D02"], scenario: { "decisao.ppPesquisaDireta": true } },
    { id: "tr-bens-servicos--nao-continuo", slug: "tr-bens-servicos", findings: ["D03", "D04"], scenario: { "decisao.servicoOuFornecimentoContinuo": false } },
    { id: "projeto-basico--executivo-posterior", slug: "projeto-basico", findings: ["D05"], scenario: { "processo.naturezaObjeto": "obra", "decisao.projetoExecutivoPosterior": true } },
    { id: "contratacao-direta--emergencial", slug: "contratacao-direta", findings: ["D12"], scenario: { "decisao.hipoteseContratacaoDireta": "dispensa_emergencial" } },
  ];
  const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");

  it("compõe e renderiza todos os cenários (minuta marcada, rodapé sintético); grava artefatos e manifesto com DR01_EVIDENCE_DIR", async () => {
    const dir = process.env.DR01_EVIDENCE_DIR;
    const entries: Record<string, unknown>[] = [];
    for (const s of SCENARIOS) {
      const p = dr01(s.slug);
      const text = composedText(p, s.scenario);
      const model = buildInstitutionalModel(text, {
        organizationName: "Município Sintético de Homologação (tenant 975101)", documentTitle: `${p.displayName}`,
        processNumber: "DR01/2026 (sintético)", object: "Processo SINTÉTICO — DOC-READINESS-01", statusLabel: "RASCUNHO", isDraft: true, version: 1,
        exportedAtLabel: "15/12/2026", draftMarking: "MINUTA — NÃO EMITIDA OFICIALMENTE — CANDIDATA PENDENTE DE REVISÃO COMPETENTE",
        notices: ["Artefato SINTÉTICO da candidata DOC-READINESS-01: dados de amostra; proposta de redação NÃO revisada juridicamente; não é recuperação de artefato histórico."],
      });
      const docx = await renderInstitutionalDOCX(model);
      const pdf = await renderInstitutionalPDF(model);
      expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
      expect(docx.length).toBeGreaterThan(5_000);
      expect(text).not.toMatch(/SYSTEM NOTE|NÃO EXPORTAR|\{\{/);
      const df = (p.provenance as unknown as { derivedFrom: { patchSetSha256: string; semanticHash: string; sourceLogicalVersion: string } }).derivedFrom;
      entries.push({
        artifactId: `DR01-SYN-${s.id}`, slug: p.slug, modelKey: p.modelKey, candidateSourceLogicalVersion: p.provenance.sourceLogicalVersion,
        catalogVersion: p.catalog.version, candidateSemanticHash: p.report.astSemanticHash, baseSourceLogicalVersion: df.sourceLogicalVersion,
        baseSemanticHash: df.semanticHash, patchSetSha256: df.patchSetSha256, findings: (p.provenance as unknown as { derivedFrom: { findings: string[] } }).derivedFrom.findings, scenario: s.scenario,
        files: { md: { name: `${s.id}.md`, sha256: sha(text), bytes: Buffer.byteLength(text) }, docx: { name: `${s.id}.docx`, sha256: sha(docx), bytes: docx.length }, pdf: { name: `${s.id}.pdf`, sha256: sha(pdf), bytes: pdf.length } },
      });
      if (dir) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, `${s.id}.md`), text);
        writeFileSync(path.join(dir, `${s.id}.docx`), docx);
        writeFileSync(path.join(dir, `${s.id}.pdf`), pdf);
      }
    }
    expect(entries).toHaveLength(SCENARIOS.length);
    if (dir) {
      writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify({
        schema: "dr01-synthetic-artifacts/1", mission: "DOC-READINESS-01", tenant: "SINTÉTICO 975101",
        evidenceClass: "MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED",
        notice: "Artefatos NOVOS das revisões candidatas DR01. Não são recuperação dos artefatos históricos de 14/12/2026, nem Edital v5, nem TR preliminar v2. Hash de bytes (DOCX/PDF) ≠ hash de conteúdo (MD) ≠ hash semântico da AST. O MD é reproduzível byte a byte; DOCX/PDF embutem data de geração, logo seus SHA-256 identificam ESTA exportação (não são reproduzíveis).",
        artifacts: entries,
      }, null, 2)}\n`);
    }
  }, 300_000);
});
