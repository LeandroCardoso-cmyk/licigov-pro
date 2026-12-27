/**
 * PROMPT 14.3 — referência PRELIMINAR do TR na UI do Edital: opção da minuta do TR no mesmo grupo do TR oficial, payload disjunto
 * (officialPins × preliminaryPins), aviso de pendência SÓ DE EMISSÃO, recomposição disponível e mensagens operacionais.
 */
import { beforeAll, describe, expect, it } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TR_PRELIMINARY_NOTICE, bridgeAllowsGeneration, composedTrDraftSelectionId, isPreliminaryTrPin, soleTrSelectionId, TR_SOLE_SELECTION_NOTICE, trDraftPinOf, trDraftSelectionId, trPinOf, trPinsPayload,
  type TemplateResolutionView, type TrCandidateView, type TrDraftCandidateView,
} from "@/lib/editalTemplateBridge";
import { canRecomposeDraft, reviewReadiness, revalidationIssueMessage, type ReviewStateView } from "@/lib/editalPreparation";

let Card: typeof import("./EditalTemplateBridgeCard").default;
beforeAll(async () => {
  (globalThis as { React?: unknown }).React = React;
  Card = (await import("./EditalTemplateBridgeCard")).default;
});
const h = (props: object) => renderToStaticMarkup(React.createElement(Card as React.ComponentType<never>, props as never));
const BOUND: TemplateResolutionView = {
  status: "BOUND",
  template: { bindingId: "tb1", identityId: "ti1", displayName: "Edital — Pregão Eletrônico — BLL", revisionId: "tr1", revision: 1, semanticHash: "e".repeat(64), scope: { modality: "pregao", form: "eletronica", platform: "bll" } },
};
const draft = (over: Partial<TrDraftCandidateView> = {}): TrDraftCandidateView => ({
  documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64), title: "Termo de Referência", draftStatus: "em_revisao", structuredParamsDigest: null, ...over,
});
const official = (over: Partial<TrCandidateView> = {}): TrCandidateView => ({ documentId: "od2", title: "Termo de Referência", version: 1, contentHash: "c".repeat(64), status: "emitido", createdAt: "2026-10-01T00:00:00Z", current: true, ...over });

describe("lógica pura da referência preliminar", () => {
  it("pin da minuta: só com versão confirmada pelo servidor; payload DISJUNTO (nunca oficial e preliminar juntos)", () => {
    expect(trDraftPinOf(draft())).toEqual({ documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64) });
    expect(trDraftPinOf(draft({ revision: null }))).toBeNull();
    const p = trDraftPinOf(draft())!;
    expect(isPreliminaryTrPin(p)).toBe(true);
    expect(trPinsPayload(p)).toEqual({ preliminaryPins: { TR: { documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64) } } });
    const o = trPinOf(official())!;
    expect(isPreliminaryTrPin(o)).toBe(false);
    expect(trPinsPayload(o)).toEqual({ officialPins: { TR: { documentId: "od2", version: 1, contentHash: "c".repeat(64) } } });
    expect(trPinsPayload(null)).toEqual({});
  });
  it("gate: a minuta exata do TR habilita compor a MINUTA do Edital", () => {
    expect(bridgeAllowsGeneration(BOUND, trDraftPinOf(draft())).allowed).toBe(true);
    expect(bridgeAllowsGeneration(BOUND, null, true).allowed).toBe(false);
  });
  it("MINUTA PRIMEIRO — TR já selecionado só quando não há o que escolher; devolvida, sem versão ou em dúvida ficam para a pessoa", () => {
    expect(soleTrSelectionId([], draft())).toBe(trDraftSelectionId(draft()));
    expect(soleTrSelectionId([official()], draft())).toBe("od2");                                           // o oficial é a referência que permite emitir
    expect(soleTrSelectionId([official(), official({ documentId: "od1", current: false })], null)).toBe("od2");
    expect(soleTrSelectionId([official(), official({ documentId: "od3" })], draft())).toBeNull();
    expect(soleTrSelectionId([official({ current: false })], draft())).toBeNull();
    for (const d of [null, draft({ draftStatus: "rejeitado" }), draft({ revision: null })]) expect(soleTrSelectionId([], d)).toBeNull();
  });
  it("reabertura: só reseleciona a minuta usada se ela ainda for EXATAMENTE a vigente (id + versão + hash)", () => {
    const pin = { documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64) };
    expect(composedTrDraftSelectionId(draft(), pin)).toBe(trDraftSelectionId(draft()));
    expect(composedTrDraftSelectionId(draft({ revision: 4, contentHash: "f".repeat(64) }), pin)).toBeNull(); // minuta alterada ⇒ nada escolhido
    expect(composedTrDraftSelectionId(null, pin)).toBeNull();
  });
});

describe("EditalTemplateBridgeCard com minuta do TR", () => {
  it("lista a minuta como opção PRELIMINAR (versão, estado, ainda não emitida) ao lado do TR oficial", () => {
    const html = h({ resolution: BOUND, candidates: [official()], selectedTrId: null, onSelectTr: () => undefined, draftCandidate: draft() });
    for (const t of ['data-reference="OFFICIAL"', 'data-reference="PRELIMINARY"', "Minuta preliminar do TR", "versão 3", "em revisão", "ainda não emitida oficialmente"]) expect(html, t).toContain(t);
    expect(html).not.toContain("TR_OFICIAL_EXATO_NECESSARIO");
  });
  it("seleção automática é declarada na tela e continua trocável", () => {
    const props = { resolution: BOUND, candidates: [], selectedTrId: trDraftSelectionId(draft()), onSelectTr: () => undefined, draftCandidate: draft() };
    expect(h({ ...props, soleSelection: true })).toContain(TR_SOLE_SELECTION_NOTICE);
    expect(h(props)).not.toContain(TR_SOLE_SELECTION_NOTICE);
  });
  it("sem TR oficial emitido, mas com minuta: não exibe o erro de TR obrigatório; selecionada ⇒ aviso de pendência só de emissão", () => {
    const html = h({ resolution: BOUND, candidates: [], selectedTrId: trDraftSelectionId(draft()), onSelectTr: () => undefined, draftCandidate: draft() });
    expect(html).not.toContain('data-code="TR_OFICIAL_EXATO_NECESSARIO"');
    expect(html).toContain('data-testid="edital-tr-preliminary-notice"');
    expect(html).toContain(TR_PRELIMINARY_NOTICE.slice(0, 40));
  });
  it("minuta sem versão confirmada pelo histórico não é selecionável", () => {
    const html = h({ resolution: BOUND, candidates: [], selectedTrId: null, onSelectTr: () => undefined, draftCandidate: draft({ revision: null }) });
    expect(html).toContain("não selecionável");
    expect(html).toMatch(/disabled=""[^>]*name="edital-tr-pin"|name="edital-tr-pin"[^>]*disabled=""/);
  });
});

describe("revisão: pendências só de emissão e recomposição", () => {
  const review = (over: Partial<ReviewStateView> = {}): ReviewStateView => ({
    composedByTemplate: true, unresolvedMarkers: { count: 0, slots: [], samples: [] }, structuralDeviations: [], aiNarratives: [], slots: [],
    revalidation: { status: "BLOCKED", issues: [{ code: "PRELIMINARY_REFERENCE_NOT_ISSUABLE", path: "preliminary:TR", message: "x" }] },
    preliminaryReferences: [{ kind: "TR", documentId: "gd-tr-1", revision: 3, draftStatus: "em_revisao", stale: false }], ...over,
  });
  it("mensagens operacionais (sem jargão) para preliminar, minuta alterada e incoerência financeira", () => {
    expect(revalidationIssueMessage({ code: "PRELIMINARY_REFERENCE_NOT_ISSUABLE", path: "preliminary:TR", message: "" })).toMatch(/emita o TR, selecione o TR oficial e recomponha/);
    expect(revalidationIssueMessage({ code: "SOURCE_UNAVAILABLE", path: "preliminary:TR", message: "" })).toMatch(/minuta do TR usada nesta composição foi alterada/);
    expect(revalidationIssueMessage({ code: "BUDGET_ITEMS_DIVERGENT", path: "julgamento.valorEstimado", message: "" })).toMatch(/Pesquisa de Preços/);
    expect(reviewReadiness(review()).ready).toBe(false);
  });
  it("minuta com referência preliminar ⇒ recomposição governada disponível (trocar pela minuta atual ou pelo TR oficial)", () => {
    expect(canRecomposeDraft(null, review())).toBe(true);
    expect(canRecomposeDraft(null, review({ preliminaryReferences: [], revalidation: { status: "PASSED", issues: [] } }))).toBe(false);
  });
});

describe("auditoria 14.3 — seleção explícita presa à versão exibida", () => {
  it("a mesma minuta (mesmo id) em outra versão NÃO corresponde à seleção anterior", () => {
    const sel = trDraftSelectionId(draft());
    expect(sel).toContain(":3:");
    expect(trDraftSelectionId(draft({ revision: 4, contentHash: "f".repeat(64) }))).not.toBe(sel);
  });
});

describe("PROMPT 14.3.1 (Frente C) — minuta do TR DEVOLVIDA para ajustes", () => {
  const returned = draft({ draftStatus: "rejeitado" });
  it("sem ciência explícita não há pin; com ciência o pin carrega a ciência (servidor exige)", () => {
    expect(trDraftPinOf(returned)).toBeNull();
    const pin = trDraftPinOf(returned, true);
    expect(pin).toEqual({ documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64), acknowledgeReturnedForAdjustments: true });
    expect(trPinsPayload(pin)).toEqual({ preliminaryPins: { TR: pin } });
    // minuta não devolvida: a ciência nunca entra no payload
    expect(trPinsPayload(trDraftPinOf(draft(), true))).toEqual({ preliminaryPins: { TR: { documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64) } } });
  });
  it("nunca é reescolhida automaticamente a partir da composição anterior", () => {
    expect(composedTrDraftSelectionId(returned, { documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64) })).toBeNull();
    expect(composedTrDraftSelectionId(draft(), { documentId: "gd-tr-1", revision: 3, contentHash: "d".repeat(64) })).toBe(trDraftSelectionId(draft()));
  });
  it("card: estado real destacado, aviso e caixa de ciência só quando a minuta devolvida está selecionada; nunca 'aprovado'/'emitido'", () => {
    const sel = trDraftSelectionId(returned);
    const html = h({ resolution: BOUND, candidates: [], selectedTrId: sel, onSelectTr: () => {}, draftCandidate: returned });
    expect(html).toContain("devolvida para ajustes");
    expect(html).toContain('data-testid="edital-tr-returned-warning"');
    expect(html).toContain('data-testid="edital-tr-returned-ack"');
    expect(html).toMatch(/data-testid="edital-tr-draft-status"[^>]*>devolvida para ajustes</);
    expect(html).toContain("ainda não emitida oficialmente");
    const unselected = h({ resolution: BOUND, candidates: [], selectedTrId: null, onSelectTr: () => {}, draftCandidate: returned });
    expect(unselected).not.toContain('data-testid="edital-tr-returned-warning"');
  });
  it("L) versão não demonstrável (origem legada): motivo explicado, opção desabilitada, sem versão inventada", () => {
    const html = h({ resolution: BOUND, candidates: [], selectedTrId: null, onSelectTr: () => {}, draftCandidate: draft({ revision: null, historyState: "LEGACY_PARTIAL" }) });
    expect(html).toContain("anterior ao histórico de alterações");
    expect(html).not.toMatch(/versão \d/);
  });
});
