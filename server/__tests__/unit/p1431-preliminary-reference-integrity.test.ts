/**
 * PROMPT 14.3.1 — integridade da referência PRELIMINAR (domínio puro, sem DB; os cenários concorrentes reais estão no smoke MySQL
 * `p1431-preliminary-reference-concurrency-mysql-smoke`).
 *
 *  I–L  histórico de revisões: ledger contínuo (com e sem criação registrada), descontínuo, hash final incorreto, criação fora de ordem,
 *       retorno a conteúdo anterior, eventos sem mudança de conteúdo, rascunho LEGADO sem histórico suficiente (nunca recebe versão).
 *  A    `preliminaryReferenceDrift`: o que o ponto de consistência compara (processo, tipo, versão, hash, estado, título, linhagem).
 *  M    TR devolvido para ajustes: texto institucional e M1 registram a condição; linhagem `trparams:` no M1 (forma validada).
 *  D    coerência BUDGET × ITEMS — verificação dirigida: ausência ≠ zero, total sem quadro de valores, sigilo, arredondamento.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import { validateManifest } from "../../domain/institutionalTemplates/manifest";
import {
  assessDraftHistory, draftRevisionFromLedger, preliminaryReferenceDrift, preliminaryReferenceIssues, preliminaryReferenceText,
  type ObservedPreliminaryDraft, type PreliminaryDocumentPin, type PreliminaryDocumentReference,
} from "../../domain/institutionalTemplates/preliminaryReference";
import { assessBudgetItemsCoherence } from "../../domain/institutionalTemplates/budgetItemsCoherence";
import { BASE_SCENARIO, BLL_MODEL_DIR, BLL_ORG, bllComposeRequest } from "../helpers/institutionalTemplatesBllHarness";

const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;
const AI_SLOTS = ["justificativa-art49-lc123", "justificativa-vedacao-consorcio", "justificativa-vedacao-subcontratacao", "obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante", "finalidades-tratamento-dados"];
const NARR = AI_SLOTS.map((slotKey) => ({ organizationId: BLL_ORG, slotKey, executionId: `aiexec_${slotKey}`, text: `Texto proposto para ${slotKey}, sujeito a revisão humana.` }));
const H = (c: string) => c.repeat(64);
const e = (previousContentHash: string, newContentHash: string) => ({ previousContentHash, newContentHash });
const GOV = { governedOrigin: true } as const;
const LEGACY = { governedOrigin: false } as const;

describe("I–L — continuidade do histórico de revisões da minuta", () => {
  it("I) ledger consistente: criação registrada (VERIFIED_FROM_CREATION) e criação governada sem linha (VERIFIED)", () => {
    expect(assessDraftHistory([e("", "a"), e("a", "b"), e("b", "c")], "c", LEGACY)).toEqual({ state: "VERIFIED_FROM_CREATION", revision: 3 });
    expect(assessDraftHistory([e("a", "b"), e("b", "c")], "c", GOV)).toEqual({ state: "VERIFIED", revision: 3 });
    expect(assessDraftHistory([], "a", GOV)).toEqual({ state: "VERIFIED", revision: 1 });
  });
  it("B) retorno a conteúdo anterior (A → B → A) é OUTRA versão: a versão vem da cadeia, não só do hash final", () => {
    const h = assessDraftHistory([e("a", "b"), e("b", "a")], "a", GOV);
    expect(h).toEqual({ state: "VERIFIED", revision: 3 });
    // o pin da versão 1 (mesmo hash 'a') não corresponde mais
    const ref = { kind: "TR" as const, revision: 1, contentHash: "a", title: "TR", draftStatus: "rascunho" as const };
    expect(preliminaryReferenceDrift(ref, "p1", { processId: "p1", kind: "tr", title: "TR", status: "rascunho", contentHash: "a", history: h, structuredParamsDigest: null })).toEqual(["REVISION"]);
  });
  it("evento sem mudança de conteúdo (troca de parâmetros com o mesmo texto: anterior = posterior) mantém a cadeia e conta como versão", () => {
    expect(assessDraftHistory([e("a", "a"), e("a", "b")], "b", GOV)).toEqual({ state: "VERIFIED", revision: 3 });
  });
  it("J) ledger descontínuo (elo perdido) ⇒ INCONSISTENT, sem versão", () => {
    expect(assessDraftHistory([e("a", "b"), e("x", "c")], "c", GOV)).toEqual({ state: "INCONSISTENT", revision: null });
    expect(assessDraftHistory([e("a", "b"), e("", "c")], "c", GOV)).toEqual({ state: "INCONSISTENT", revision: null }); // criação fora da 1ª posição
  });
  it("K) hash final do ledger ≠ conteúdo atual ⇒ INCONSISTENT (alteração fora do caminho governado)", () => {
    expect(assessDraftHistory([e("a", "b")], "z", GOV)).toEqual({ state: "INCONSISTENT", revision: null });
    expect(draftRevisionFromLedger([e("a", "b")], "z")).toBeNull();
  });
  it("L) rascunho LEGADO (sem autor registrado) sem criação no ledger ⇒ LEGACY_PARTIAL: nunca recebe versão (nem 1)", () => {
    expect(assessDraftHistory([], "a", LEGACY)).toEqual({ state: "LEGACY_PARTIAL", revision: null });
    expect(assessDraftHistory([e("a", "b")], "b", LEGACY)).toEqual({ state: "LEGACY_PARTIAL", revision: null });
    // ...mas um ledger que registra a origem é verificável mesmo sem autor registrado
    expect(assessDraftHistory([e("", "a")], "a", LEGACY)).toEqual({ state: "VERIFIED_FROM_CREATION", revision: 1 });
  });
  it("compatibilidade: draftRevisionFromLedger mantém o contrato do 14.3 para origem governada", () => {
    expect(draftRevisionFromLedger([], "h1")).toBe(1);
    expect(draftRevisionFromLedger([e("", "h1")], "h1")).toBe(1);
    expect(draftRevisionFromLedger([e("h1", "h2"), e("h2", "h3")], "h3")).toBe(3);
    expect(draftRevisionFromLedger([], "h1", LEGACY)).toBeNull();
  });
});

describe("A — o que o ponto de consistência compara", () => {
  const ref: Pick<PreliminaryDocumentReference, "kind" | "revision" | "contentHash" | "title" | "draftStatus" | "structuredParamsDigest"> = {
    kind: "TR", revision: 2, contentHash: H("c"), title: "Termo de Referência", draftStatus: "em_revisao", structuredParamsDigest: H("e"),
  };
  const ok: ObservedPreliminaryDraft = {
    processId: "proc-1", kind: "tr", title: "Termo de Referência", status: "em_revisao", contentHash: H("c"),
    history: { state: "VERIFIED", revision: 2 }, structuredParamsDigest: H("e"),
  };
  it("idêntica ⇒ consistente", () => { expect(preliminaryReferenceDrift(ref, "proc-1", ok)).toEqual([]); });
  it("cada divergência é nomeada (sem valores)", () => {
    expect(preliminaryReferenceDrift(ref, "proc-1", null)).toEqual(["NOT_FOUND"]);
    expect(preliminaryReferenceDrift(ref, "proc-2", ok)).toEqual(["PROCESS"]);                                   // R) outro processo
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, kind: "etp" })).toEqual(["KIND"]);                   // S) tipo incorreto
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, contentHash: H("d") })).toEqual(["CONTENT_HASH"]);   // A) conteúdo
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, history: { state: "VERIFIED", revision: 3 } })).toEqual(["REVISION"]);
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, history: { state: "INCONSISTENT", revision: null } })).toEqual(["HISTORY_INCONSISTENT"]);
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, status: "rejeitado" })).toEqual(["STATUS"]);          // C) estado
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, title: "TR v2" })).toEqual(["TITLE"]);
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, structuredParamsDigest: H("f") })).toEqual(["STRUCTURED_PARAMS_LINEAGE"]); // D)
    expect(preliminaryReferenceDrift(ref, "proc-1", { ...ok, structuredParamsDigest: null })).toEqual(["STRUCTURED_PARAMS_LINEAGE"]);
  });
  it("referência sem linhagem só confere com minuta sem marcador", () => {
    const noLineage = { ...ref, structuredParamsDigest: undefined };
    expect(preliminaryReferenceDrift(noLineage, "proc-1", { ...ok, structuredParamsDigest: null })).toEqual([]);
    expect(preliminaryReferenceDrift(noLineage, "proc-1", ok)).toEqual(["STRUCTURED_PARAMS_LINEAGE"]);
  });
});

describe("M — TR devolvido para ajustes e linhagem no M1", () => {
  const pin = (over: Partial<PreliminaryDocumentPin> = {}): PreliminaryDocumentPin => ({
    organizationId: BLL_ORG, documentId: "gd_tr_004", revision: 2, contentHash: H("d"), title: "Termo de Referência", draftStatus: "rejeitado", ...over,
  });
  const compose = (p: PreliminaryDocumentPin) => {
    const r = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR, officialDocuments: {}, preliminaryDocuments: { TR: p } }));
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 600));
    return r.value;
  };
  it("texto institucional sinaliza 'devolvida para ajustes' — nunca revisada/aprovada/emitida", () => {
    expect(preliminaryReferenceText({ revision: 2, draftStatus: "rejeitado" })).toContain("(devolvida para ajustes)");
    const t = compose(pin()).content.text;
    expect(t).toContain("Termo de Referência — minuta preliminar, versão 2, ainda não emitida oficialmente (devolvida para ajustes).");
  });
  it("M1 registra estado real e a linhagem dos parâmetros; sem marcador ⇒ chave ausente (forma fechada)", () => {
    const withLineage = compose(pin({ structuredParamsDigest: H("e") })).manifest;
    expect(withLineage.preliminaryDocRefs).toEqual([expect.objectContaining({ draftStatus: "rejeitado", structuredParamsDigest: H("e") })]);
    expect(validateManifest(withLineage).ok).toBe(true);
    const without = compose(pin()).manifest;
    expect(without.preliminaryDocRefs?.[0]).not.toHaveProperty("structuredParamsDigest");
    expect(without.manifestHash).not.toBe(withLineage.manifestHash);
    expect(preliminaryReferenceIssues({ ...without.preliminaryDocRefs![0], structuredParamsDigest: "abc" })).toContain("structuredParamsDigest deve ser sha256");
  });
});

describe("D — coerência BUDGET × ITEMS (verificação dirigida)", () => {
  const V = (total: unknown, rows: unknown, sig = false) => ({ "julgamento.valorEstimado": total, "processo.quadroItensContratacao": rows, "controle.orcamentoSigilosoSimNao": sig });
  it("total presente e quadro SEM valores ⇒ DIVERGENT (ausência nunca vira coerência nem zero)", () => {
    expect(assessBudgetItemsCoherence(V(100_00, [{ item: "1" }, { item: "2" }]))).toEqual({ status: "DIVERGENT", code: "ITEM_VALUES_MISSING", items: 2, itemsWithoutValue: 2 });
  });
  it("total ZERO com itens sem valor ⇒ DIVERGENT (zero sem procedência não é coerente)", () => {
    expect(assessBudgetItemsCoherence(V(0, [{ item: "1" }])).status).toBe("DIVERGENT");
  });
  it("valores efetivamente zero e presentes ⇒ coerente (zero com procedência ≠ ausência)", () => {
    expect(assessBudgetItemsCoherence(V(0, [{ valorTotalEstimado: 0 }]))).toEqual({ status: "COHERENT", items: 1 });
  });
  it("valores não inteiros/negativos/textuais (cotação demonstrativa, 'indisponível') nunca contam como valor", () => {
    expect(assessBudgetItemsCoherence(V(100, [{ valorTotalEstimado: "100" }])).status).toBe("DIVERGENT");
    expect(assessBudgetItemsCoherence(V(100, [{ valorTotalEstimado: -100 }])).status).toBe("DIVERGENT");
    expect(assessBudgetItemsCoherence(V(100, [{ valorTotalEstimado: 99.5 }])).status).toBe("DIVERGENT");
  });
  it("arredondamento por item tolerado (≤ 1 centavo/item); acima ⇒ TOTAL_MISMATCH", () => {
    expect(assessBudgetItemsCoherence(V(301, [{ valorTotalEstimado: 100 }, { valorTotalEstimado: 100 }, { valorTotalEstimado: 100 }])).status).toBe("COHERENT");
    expect(assessBudgetItemsCoherence(V(304, [{ valorTotalEstimado: 100 }, { valorTotalEstimado: 100 }, { valorTotalEstimado: 100 }]))).toMatchObject({ status: "DIVERGENT", code: "TOTAL_MISMATCH" });
  });
  it("ausência integral de estimativa ⇒ NOT_APPLICABLE (a obrigatoriedade é da regra de completude; nada é comparado nem inventado)", () => {
    expect(assessBudgetItemsCoherence(V(undefined, [{ valorTotalEstimado: 1 }]))).toEqual({ status: "NOT_APPLICABLE", reason: "NO_TOTAL" });
  });
  it("orçamento sigiloso ⇒ NOT_APPLICABLE antes de ler qualquer valor; o resultado nunca carrega valores", () => {
    const r = assessBudgetItemsCoherence(V(123_45, [{ valorTotalEstimado: 1 }], true));
    expect(r).toEqual({ status: "NOT_APPLICABLE", reason: "SIGILOSO" });
    expect(JSON.stringify(assessBudgetItemsCoherence(V(123_45, [{ valorTotalEstimado: 1 }])))).not.toMatch(/12345|123,45/);
  });
});
