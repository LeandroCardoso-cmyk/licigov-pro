/**
 * PROMPT 14.3 — composição com REFERÊNCIA PRELIMINAR (minuta exata do TR) e coerência BUDGET × ITEMS (domínio puro, sem DB).
 * Cobre: texto institucional do Anexo/referência, contrato disjunto no M1 (officialDocRefs × preliminaryDocRefs), replay de M1 histórico
 * (hash inalterado sem preliminar), recusas de forma (tenant, pin incompleto, oficial+preliminar), M2 nunca com preliminar, detecção de
 * troca de autoridade (preliminar → preliminar nova / oficial), linhagem dos parâmetros do TR da minuta e coerência financeira sem vazamento.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import { validateManifest } from "../../domain/institutionalTemplates/manifest";
import { changedAuthorities, sourceRefreshRecompositionAllowed } from "../../domain/institutionalTemplates/revalidation";
import {
  draftRevisionFromLedger, preliminaryPinIssues, preliminaryReferenceText, type PreliminaryDocumentPin,
} from "../../domain/institutionalTemplates/preliminaryReference";
import { assessBudgetItemsCoherence, budgetItemsDivergenceMark } from "../../domain/institutionalTemplates/budgetItemsCoherence";
import { checkPreliminaryTrLineage } from "../../services/institutionalTemplates/editalContextReuse";
import { BASE_SCENARIO, BLL_MODEL_DIR, BLL_ORG, bllComposeRequest } from "../helpers/institutionalTemplatesBllHarness";

const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;
const AI_SLOTS = ["justificativa-art49-lc123", "justificativa-vedacao-consorcio", "justificativa-vedacao-subcontratacao", "obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante", "finalidades-tratamento-dados"];
const NARR = AI_SLOTS.map((slotKey) => ({ organizationId: BLL_ORG, slotKey, executionId: `aiexec_${slotKey}`, text: `Texto proposto para ${slotKey}, sujeito a revisão humana.` }));

const prelim = (over: Partial<PreliminaryDocumentPin> = {}): PreliminaryDocumentPin => ({
  organizationId: BLL_ORG, documentId: "gd_tr_004", revision: 3, contentHash: "d".repeat(64), title: "Termo de Referência", draftStatus: "em_revisao", ...over,
});
const composePrelim = (pin = prelim(), scenario = BASE_SCENARIO) =>
  composeTemplate(bllComposeRequest(ast, scenario, { aiNarratives: NARR, officialDocuments: {}, preliminaryDocuments: { TR: pin } }));
const composeOfficial = (scenario = BASE_SCENARIO) => composeTemplate(bllComposeRequest(ast, scenario, { aiNarratives: NARR }));
const ok = <T,>(r: { ok: true; value: T } | { ok: false; issues: unknown }): T => { if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800)); return r.value; };

describe("A — R1 composta com a minuta EXATA do TR", () => {
  it("texto institucional inequívoco (minuta preliminar, versão N, não emitida); sem id/hash no texto; nunca 'versão oficial emitida' para o TR", () => {
    const v = ok(composePrelim());
    const t = v.content.text;
    expect(t).toContain("Documento de referência: Termo de Referência — minuta preliminar, versão 3, ainda não emitida oficialmente (em revisão).");
    expect(t).not.toContain("Termo de Referência — versão oficial emitida no processo");
    expect(t).not.toContain("gd_tr_004");
    expect(t).not.toContain("d".repeat(64));
    expect(t).not.toMatch(/\[REVISAR/); // a referência preliminar é pendência SÓ de emissão (a minuta exporta limpa)
  });
  it("M1: referência no contrato DISJUNTO preliminaryDocRefs; nada em officialDocRefs; manifest válido", () => {
    const m = ok(composePrelim()).manifest;
    expect(m.officialDocRefs).toEqual([]);
    expect(m.preliminaryDocRefs).toEqual([{
      referenceStatus: "PRELIMINARY", kind: "TR", role: "termo-referencia", order: 1, documentId: "gd_tr_004", revision: 3,
      contentHash: "d".repeat(64), title: "Termo de Referência", draftStatus: "em_revisao",
    }]);
    expect(validateManifest(m).ok).toBe(true);
  });
  it("replay/hash histórico: composição com TR OFICIAL não ganha a chave (M1 idêntico ao de antes do 14.3) e é determinística", () => {
    const a = ok(composeOfficial()).manifest;
    const b = ok(composeOfficial()).manifest;
    expect(Object.prototype.hasOwnProperty.call(a, "preliminaryDocRefs")).toBe(false);
    expect(a.manifestHash).toBe(b.manifestHash);
    expect(ok(composePrelim()).manifest.manifestHash).toBe(ok(composePrelim()).manifest.manifestHash);
    expect(ok(composePrelim()).manifest.manifestHash).not.toBe(a.manifestHash);
  });
  it("versão diferente da minuta ⇒ M1 diferente (sem colisão de replay entre versões)", () => {
    expect(ok(composePrelim(prelim({ revision: 4, contentHash: "e".repeat(64) }))).manifest.id)
      .not.toBe(ok(composePrelim()).manifest.id);
  });
});

describe("L — referências forjadas / outro tenant / incompletas / duplicadas", () => {
  it("pin de OUTRO órgão ⇒ CROSS_TENANT_REFERENCE; pin incompleto/hash inválido ⇒ REFERENCE_NOT_PINNED", () => {
    expect(preliminaryPinIssues(prelim({ organizationId: 1 }), BLL_ORG)).toContain("CROSS_TENANT_REFERENCE");
    expect(preliminaryPinIssues(prelim({ contentHash: "xyz" }), BLL_ORG)).toContain("REFERENCE_NOT_PINNED");
    expect(preliminaryPinIssues(prelim({ revision: 0 }), BLL_ORG)).toContain("REFERENCE_NOT_PINNED");
    const r = composePrelim(prelim({ organizationId: 1 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.code)).toContain("CROSS_TENANT_REFERENCE");
  });
  it("oficial E preliminar para o MESMO tipo ⇒ recusado (uma autoridade por referência)", () => {
    const r = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR, preliminaryDocuments: { TR: prelim() } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.code)).toContain("REFERENCE_NOT_PINNED");
  });
  it("sem nenhum pin ⇒ REFERENCE_NOT_PINNED (nunca 'a última' implícita)", () => {
    const r = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR, officialDocuments: {} }));
    expect(r.ok).toBe(false);
  });
  it("manifest: chave extra, referenceStatus forjado, ordem duplicada com oficial ⇒ MANIFEST_INVALID", () => {
    const m = ok(composePrelim()).manifest;
    const ref = m.preliminaryDocRefs![0];
    expect(validateManifest({ ...m, preliminaryDocRefs: [{ ...ref, extra: 1 } as never] }).ok).toBe(false);
    expect(validateManifest({ ...m, preliminaryDocRefs: [{ ...ref, referenceStatus: "OFFICIAL" } as never] }).ok).toBe(false);
    const off = ok(composeOfficial()).manifest.officialDocRefs[0];
    expect(validateManifest({ ...m, officialDocRefs: [off] }).ok).toBe(false); // mesma ordem 1 nos dois contratos
  });
  it("M2 (ISSUANCE) NUNCA carrega referência preliminar", () => {
    const m = ok(composePrelim()).manifest;
    const r = validateManifest({ ...m, stage: "ISSUANCE", derivedFromManifestId: m.id, documentContentHash: m.composedOutputHash, humanEditRefs: [], canonicalRevalidation: { status: "PASSED", checkedAt: m.createdAt, structuralDeviations: [], protectedNodes: [], checkedAuthorities: [] } } as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.path === "preliminaryDocRefs")).toBe(true);
  });
});

describe("F/G — troca de autoridade: minuta alterada e recomposição com o TR oficial", () => {
  it("preliminar v3 → preliminar v4 e preliminar → oficial são mudanças de autoridade (recomposição governada da R1 permitida)", () => {
    const p3 = ok(composePrelim()).manifest;
    const p4 = ok(composePrelim(prelim({ revision: 4, contentHash: "e".repeat(64) }))).manifest;
    const off = ok(composeOfficial()).manifest;
    expect(changedAuthorities(p3, p4)).toContain("preliminary:termo-referencia");
    expect(changedAuthorities(p3, off)).toEqual(expect.arrayContaining(["preliminary:termo-referencia", "official:termo-referencia"]));
    expect(sourceRefreshRecompositionAllowed(p3, off)).toBe(true);
    expect(sourceRefreshRecompositionAllowed(p3, p4)).toBe(true);
    expect(changedAuthorities(p3, ok(composePrelim()).manifest)).toEqual([]); // mesma minuta ⇒ nada mudou (replay)
  });
  it("M1 históricos sem preliminar: changedAuthorities inalterado", () => {
    const a = ok(composeOfficial()).manifest;
    expect(changedAuthorities(a, ok(composeOfficial()).manifest)).toEqual([]);
  });
  it("revisão ordinal da minuta pelo ledger: criação = 1, cada alteração material +1; ledger que não termina no hash atual ⇒ não verificável", () => {
    expect(draftRevisionFromLedger([], "h1")).toBe(1);
    expect(draftRevisionFromLedger([{ previousContentHash: "", newContentHash: "h1" }], "h1")).toBe(1);
    expect(draftRevisionFromLedger([{ previousContentHash: "h1", newContentHash: "h2" }, { previousContentHash: "h2", newContentHash: "h3" }], "h3")).toBe(3);
    expect(draftRevisionFromLedger([{ previousContentHash: "h1", newContentHash: "h2" }], "hX")).toBeNull();
  });
  it("texto da referência por estado real do rascunho (nunca 'emitido')", () => {
    expect(preliminaryReferenceText({ revision: 1, draftStatus: "rascunho" })).toMatch(/^minuta preliminar, versão 1, ainda não emitida oficialmente \(em elaboração\)/);
    expect(preliminaryReferenceText({ revision: 2, draftStatus: "aprovado" })).not.toMatch(/emitid[oa] oficialmente\)/);
  });
});

describe("C — reaproveitamento dos parâmetros estruturados do TR: SÓ da mesma minuta exata", () => {
  const reuse = (digest: string, set: boolean) => ({ trDigest: digest, trParams: new Map(set ? [["x", { status: "SET" }]] : []) as never });
  it("mesma minuta (marcador = digest atual) ⇒ reutiliza; divergente ⇒ SOURCE_CHANGED; sem marcador com parâmetros ⇒ LINEAGE_UNAVAILABLE", () => {
    expect(checkPreliminaryTrLineage("a".repeat(64), reuse("a".repeat(64), true))).toBeNull();
    expect(checkPreliminaryTrLineage("a".repeat(64), reuse("b".repeat(64), true))).toBe("TR_PRELIMINARY_SOURCE_CHANGED");
    expect(checkPreliminaryTrLineage(null, reuse("b".repeat(64), true))).toBe("TR_PRELIMINARY_LINEAGE_UNAVAILABLE");
    expect(checkPreliminaryTrLineage(null, reuse("b".repeat(64), false))).toBeNull(); // nada estruturado a reaproveitar
  });
});

describe("H/I/J — coerência BUDGET × ITEMS, sigilo e preços indisponíveis", () => {
  const row = (total: unknown) => ({ item: "1", valorTotalEstimado: total });
  it("regras puras: coerente, tolerância de arredondamento (1 centavo/item), divergência, itens sem preço, sigiloso, sem total", () => {
    // Fixture 004/2026: Notebook 10 × R$ 4.500,00 · Monitor 15 × R$ 1.200,00 · Mouse 30 × R$ 80,00 = R$ 65.400,00
    const items = [row(4_500_000), row(1_800_000), row(240_000)];
    const base = { "julgamento.valorEstimado": 6_540_000, "processo.quadroItensContratacao": items, "controle.orcamentoSigilosoSimNao": false };
    expect(assessBudgetItemsCoherence(base)).toEqual({ status: "COHERENT", items: 3 });
    expect(assessBudgetItemsCoherence({ ...base, "julgamento.valorEstimado": 6_540_003 }).status).toBe("COHERENT");
    expect(assessBudgetItemsCoherence({ ...base, "julgamento.valorEstimado": 6_540_004 })).toMatchObject({ status: "DIVERGENT", code: "TOTAL_MISMATCH" });
    expect(assessBudgetItemsCoherence({ ...base, "processo.quadroItensContratacao": [row(4_500_000), row(undefined), row(null)] }))
      .toEqual({ status: "DIVERGENT", code: "ITEM_VALUES_MISSING", items: 3, itemsWithoutValue: 2 });
    expect(assessBudgetItemsCoherence({ ...base, "controle.orcamentoSigilosoSimNao": true })).toEqual({ status: "NOT_APPLICABLE", reason: "SIGILOSO" });
    expect(assessBudgetItemsCoherence({ ...base, "julgamento.valorEstimado": undefined })).toEqual({ status: "NOT_APPLICABLE", reason: "NO_TOTAL" });
    expect(assessBudgetItemsCoherence({ ...base, "julgamento.valorEstimado": 0, "processo.quadroItensContratacao": [] }).status).toBe("NOT_APPLICABLE");
    // valor negativo / fracionário (cotação fictícia/inválida) nunca vira número válido
    expect(assessBudgetItemsCoherence({ ...base, "processo.quadroItensContratacao": [row(-1), row(1.5), row("10")] })).toMatchObject({ code: "ITEM_VALUES_MISSING", itemsWithoutValue: 3 });
  });
  it("marcador governado SEM valores monetários", () => {
    for (const c of [
      { status: "DIVERGENT", code: "TOTAL_MISMATCH", items: 3, itemsWithoutValue: 0 },
      { status: "DIVERGENT", code: "ITEM_VALUES_MISSING", items: 3, itemsWithoutValue: 1 },
    ] as const) {
      const m = budgetItemsDivergenceMark(c);
      expect(m).toMatch(/^\[REVISAR: /);
      expect(m).not.toMatch(/R\$|\d+,\d{2}/);
    }
  });
  it("composição: divergência mantém o valor declarado + marcador explícito (bloqueia emissão); coerente ⇒ sem marcador", () => {
    const divergent = { ...BASE_SCENARIO, "processo.quadroItensContratacao": [{ item: "1", descricao: "Notebook", unidade: "un", quantidade: 10, regimeParticipacao: "Ampla", valorUnitarioEstimado: 450_000, valorTotalEstimado: 4_500_000 }] };
    const t = ok(composeOfficial(divergent)).content.text;
    expect(t).toContain("9.876,54"); // valor declarado mantido (nunca substituído em silêncio)
    expect(t).toContain("[REVISAR: valor total estimado diverge da soma dos valores do quadro de itens");
    expect(ok(composeOfficial()).content.text).not.toMatch(/\[REVISAR/);
  });
  it("sigiloso: nenhum valor nem marcador financeiro no texto (sem vazamento pela verificação)", () => {
    const divergentSig = {
      ...BASE_SCENARIO, "controle.orcamentoSigilosoSimNao": true,
      "processo.quadroItensContratacao": [{ item: "1", descricao: "Notebook", unidade: "un", quantidade: 10, regimeParticipacao: "Ampla", valorTotalEstimado: 4_500_000 }],
    };
    const t = ok(composeOfficial(divergentSig)).content.text;
    expect(t).not.toContain("9.876,54");
    expect(t).not.toContain("valor total estimado diverge");
  });
});
