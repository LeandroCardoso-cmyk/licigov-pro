/** LICIGOV-FAST MINUTA ASSISTIDA 01 — ação assistida do Edital: apresentação (SSR), regras puras e guardas da tela. */
import { beforeAll, describe, expect, it } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import EditalGenerateCta, { type EditalGenerateCtaProps } from "./EditalGenerateCta";
import { ASSISTED_SOURCE_CHANGED_MESSAGE, assistedExecutionOf, EditalSuggestionList, isAssistedSourceChanged, proposalAttemptEnded } from "./EditalAssistedDraft";
import type { ReviewStateView } from "@/lib/editalPreparation";
import { aiSuggestionSummary, EditalTemplateReviewView } from "./EditalTemplateReviewPanel";
import type { DfdProposalSet } from "./dfdProposalView";

beforeAll(() => { (globalThis as unknown as { React: typeof React }).React = React; });

const noop = () => undefined;
const cta = (over: Partial<EditalGenerateCtaProps> = {}) => renderToStaticMarkup(React.createElement(EditalGenerateCta, {
  cta: { primary: "GENERATE", primaryLabel: "Gerar minuta do edital com pendências" }, disabled: false, pending: false, bound: true, onGenerate: noop,
  assist: { pending: false, hasSuggestions: false, onAssist: noop, onRemove: noop }, ...over,
}));
const set = (proposals: DfdProposalSet["proposals"]) => ({ proposalKey: "k", assistedDraftId: "e1", proposals, gaps: [], divergences: [], registered: [], warnings: [], source: null, explanation: { executionId: "e1", promptVersion: "p" } }) as DfdProposalSet;

describe("ação principal do Edital", () => {
  it("com modelo: a assistida vem primeiro, declara a chamada de IA e a composição sem IA continua ao lado", () => {
    const html = cta();
    expect(html.indexOf("Elaborar minuta assistida")).toBeGreaterThan(-1);
    expect(html.indexOf("Elaborar minuta assistida")).toBeLessThan(html.indexOf("Gerar minuta do edital com pendências"));
    expect(html).toContain("faz uma chamada de IA");
    expect(html).not.toContain("Retirar sugestões da IA");
  });
  it("com sugestões na minuta: oferece refazer e retirar", () => {
    const html = cta({ assist: { pending: false, hasSuggestions: true, onAssist: noop, onRemove: noop } });
    expect(html).toContain("Refazer minuta assistida");
    expect(html).toContain("Retirar sugestões da IA");
  });
  it("sem modelo, ou com pendência que impede a minuta, a assistida não aparece; desabilitada, segue as mesmas regras do outro botão", () => {
    expect(cta({ assist: null })).not.toContain("minuta assistida");
    expect(cta({ cta: { primary: "RESOLVE_PENDING", primaryLabel: "Resolver pendências" } })).not.toContain("edital-assisted-draft");
    expect((cta({ disabled: true }).match(/disabled=""/g) ?? []).length).toBe(2);
  });
});

describe("regras puras", () => {
  const n = (slotKey: string, executionId: string) => ({ slotKey, executionId, humanAccepted: false });
  it("a recomposição mantém a proposta usada; sem minuta por modelo ou com origens diferentes, nenhuma é presumida", () => {
    expect(assistedExecutionOf({ composedByTemplate: true, aiNarratives: [n("campo:a", "e1"), n("obrigacoes", "e1")] })).toBe("e1");
    expect(assistedExecutionOf({ composedByTemplate: true, aiNarratives: [n("a", "e1"), n("b", "e2")] })).toBeNull();
    expect(assistedExecutionOf({ composedByTemplate: false, aiNarratives: [n("a", "e1")] })).toBeNull();
    expect(assistedExecutionOf(undefined)).toBeNull();
  });
  it("queda de rede ou pedido em andamento repete a mesma chave; resposta do servidor encerra a tentativa", () => {
    expect(proposalAttemptEnded({ message: "Failed to fetch" })).toBe(false);
    expect(proposalAttemptEnded({ message: "GENERATION_IN_PROGRESS: em processamento", data: { code: "CONFLICT" } })).toBe(false);
    expect(proposalAttemptEnded({ message: "falha", data: { code: "INTERNAL_SERVER_ERROR" } })).toBe(true);
  });
  it("fonte alterada vira orientação do que fazer, sem código", () => {
    expect(isAssistedSourceChanged("STALE_STATE: ASSISTED_DRAFT_SOURCE_CHANGED: o documento mudou")).toBe(true);
    expect(isAssistedSourceChanged("outro erro")).toBe(false);
    expect(ASSISTED_SOURCE_CHANGED_MESSAGE).not.toMatch(/[A-Z]{3,}_/);
  });
});

describe("sugestões apresentadas", () => {
  it("mostram rótulo, natureza e trecho de apoio; sem sugestão nada aparece", () => {
    const html = renderToStaticMarkup(React.createElement(EditalSuggestionList, { initiallyOpen: true, set: set([
      { name: "contratacao.prazoExecucao", label: "Prazo de execução", kind: "fato_extraido", value: "15 dias", evidence: { origin: "documento", excerpt: "no prazo de 15 dias" } },
      { name: "obrigacoes", label: "Obrigações do contratado", kind: "sugestao_tecnica", value: "Entregar o material novo.", evidence: { origin: "nenhuma", excerpt: "" } },
    ]) }));
    expect(html).toContain("Sugestões da IA nesta minuta (2)");
    expect(html).toContain("Copiado da fonte");
    expect(html).toContain("no prazo de 15 dias");
    expect(html).toContain("sem apoio em documento");
    expect(html).not.toContain("contratacao.prazoExecucao");
    expect(renderToStaticMarkup(React.createElement(EditalSuggestionList, { set: set([]) }))).toBe("");
  });
  it("o painel de revisão conta as sugestões, sem chave interna", () => {
    const text = aiSuggestionSummary([{ slotKey: "campo:x", executionId: "e", humanAccepted: false }, { slotKey: "y", executionId: "e", humanAccepted: true }]);
    expect(text).toContain("Sugestões da IA nesta minuta: 2 (1 aguardando conferência de uma pessoa; 1 aceita por pessoa)");
    expect(text).not.toContain("campo:");
  });
});

describe("aceite do trecho escrito pela IA", () => {
  const state = (humanAccepted: boolean): ReviewStateView => ({
    composedByTemplate: true, generationManifestId: "m", unresolvedMarkers: { count: 0, slots: [], samples: [] }, structuralDeviations: [], revalidation: { status: "PASSED", issues: [] },
    aiNarratives: [{ slotKey: "obrigacoes-x", executionId: "e", outputHash: "h", label: "Obrigações do contratado", humanAccepted }, { slotKey: "campo:y", executionId: "e", outputHash: "h2", label: "Prazo", humanAccepted: false }],
  });
  const render = (s: ReviewStateView, extra = {}) => renderToStaticMarkup(React.createElement(EditalTemplateReviewView, { state: s, selected: new Set<string>(), onToggle: () => {}, onAcknowledge: () => {}, onAcknowledgeSelected: () => {}, onAcceptNarrative: () => {}, ...extra }));
  it("oferece o aceite do trecho do modelo e nunca o de proposta de campo", () => {
    const html = render(state(false));
    expect(html).toContain("Obrigações do contratado");
    expect(html.match(/Li e aceito este trecho/g)).toHaveLength(1);
    expect(html).not.toContain("Prazo");
    expect(render(state(true))).not.toContain("Li e aceito este trecho");
  });
  it("com alteração não salva o aceite fica desabilitado, com o motivo", () => {
    const html = render(state(false), { slotDisabledReason: "Salve antes." });
    expect(html).toContain("Salve antes.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Li e aceito este trecho/);
  });
});

describe("tela do Edital", () => {
  const src = readFileSync(path.resolve("client/src/components/procurement/EditalWorkspace.tsx"), "utf8");
  it("a proposta e a minuta usam o mesmo TR exato; a confirmação repete o mesmo pedido", () => {
    expect(src).toContain("assisted.request({ ...boundParams, ...trPinsPayload(trPin) })");
    expect(src).toContain("aiExecutionIds: [execution]");
    expect(src).toContain("handleGenerate(true, pendingRequest.current.execution, pendingRequest.current.okText, pendingRequest.current.pin)");
  });
  it("proposta recebida e ainda não usada é reaproveitada; sem proposta nova ou sem o estado da minuta, a atual não é recomposta", () => {
    const hook = readFileSync(path.resolve("client/src/components/procurement/EditalAssistedDraft.tsx"), "utf8");
    expect(hook).toContain("if (unused.current?.scope === scope) return");
    expect(src).toContain("if (n === 0 && latestDraft.current)");
    expect(src).toContain("assisting || reviewUnknown ||");
  });
  it("a IA só é chamada pela ação da pessoa: nenhum efeito dispara a proposta", () => {
    expect(src.match(/handleAssist\(\)/g)).toHaveLength(1);
    expect(src).not.toMatch(/useEffect\([^;]*handleAssist/);
  });
});
