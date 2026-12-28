/** LICIGOV-FAST-DFD-FRONTEND-01 — pendências compactas e leitura da minuta do DFD (SSR estático; sem navegador). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildDFDDraft } from "../../server/domain/generatedDocument";

(globalThis as { React?: typeof React }).React = React;
const h = vi.hoisted(() => ({ view: null as unknown, sessions: [] as unknown[] }));

vi.mock("./lib/trpc", () => {
  const mutation = () => ({ mutateAsync: async () => ({}), isPending: false });
  const query = () => ({ data: h.view, isLoading: false, error: null, refetch: async () => undefined });
  return { trpc: {
    useUtils: () => ({}),
    procurementProcess: { proposeDocumentFields: { useMutation: mutation }, recordContextProposals: { useMutation: mutation }, assistedProposals: { useQuery: () => ({ data: undefined }) }, requestingUnit: { useQuery: () => ({ data: undefined }) }, recordRequestingUnit: { useMutation: mutation }, boundTemplateComposition: { useQuery: query }, saveReviewableDraft: { useMutation: mutation } },
    contractWorkspace: { templateComposition: { useQuery: () => ({ data: null, isLoading: false }) } },
    ingestion: { listSessionHistory: { useQuery: () => ({ data: { sessions: h.sessions } }) } },
    institutionalTemplates: { compose: { generate: { useMutation: mutation } }, governed: { recordProcessFields: { useMutation: mutation }, recordContractExtinctionFields: { useMutation: mutation }, recordContractMinuteFields: { useMutation: mutation } } },
  } };
});
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: () => true, hasRole: () => true }) }));
vi.mock("./components/procurement/DraftSnapshotExportDialog", () => ({ default: () => null }));

import BoundTemplateDraftSection from "./components/procurement/BoundTemplateDraftSection";
import DfdSourceFiles from "./components/procurement/DfdSourceFiles";
import { dfdPendingSummary, dfdReadingText, shortFieldLabel, supportsAssistedSections } from "./components/procurement/dfdDraftView";

const field = (name: string, label: string) => ({ name, source: "PROCESS", path: name, label, type: "text" });
const FIELDS = [field("dfd.a", "Problema a ser resolvido (necessidade; vazio bloqueia)"), field("dfd.b", "Interesse público"), field("dfd.c", "Prazo"), field("dfd.d", "Prioridade"), field("dfd.e", "Equipe")];
const view = (over: object = {}) => ({
  processId: "p1", subjectKind: "licitacao", reviewNotice: "Revisão humana obrigatória.", references: [], canCompose: true, compositionBlockedReason: null, itemsQuantity: null,
  model: { status: "BOUND", displayName: "DFD", revision: 1, semanticHash: "f".repeat(64) },
  preflight: { status: "READY_FOR_COMPOSITION", missingValues: ["dfd.a", "dfd.b", "dfd.c", "dfd.d"], pendingDecisions: ["dfd.e", "politica.x"], missingTableCells: [] },
  governed: { catalogVersion: "c", processRecordRevision: 0, currentBySource: {}, blockingFields: FIELDS }, draft: null, review: null, ...over,
});
const html = (kind: "dfd" | "etp" | "tr" | "pesquisa_precos" = "dfd") => renderToStaticMarkup(createElement(BoundTemplateDraftSection, { kind, processId: "p1", reference: "" }));

describe("DFD — ação principal e pendências compactas", () => {
  beforeEach(() => { h.view = view(); h.sessions = []; });

  it("elaborar vem antes das pendências; os campos ficam recolhidos, contados e no DOM", () => {
    const out = html();
    expect(out.indexOf("Elaborar minuta pelo modelo")).toBeGreaterThan(0);
    expect(out.indexOf("Elaborar minuta pelo modelo")).toBeLessThan(out.indexOf("Complementar informações (6 pendentes)"));
    expect(out).toMatch(/aria-expanded="false" aria-controls="dfd-complementos"/);
    expect(out).toMatch(/id="dfd-complementos"[^>]*hidden=""/);
    expect(out).toContain("Problema a ser resolvido; Interesse público; Prazo; Prioridade e mais 2");
    expect(out).toContain("A emissão oficial exige resolvê-las");
    for (const f of FIELDS) expect(out).toContain(`data-field="${f.name}"`);
    expect(out).toContain("Perfil de Licitações do órgão");
    expect(out).not.toContain("Nada é preenchido automaticamente");
  });
  it("composição bloqueada no servidor: motivo visível, campos já abertos e sem botão de elaborar", () => {
    h.view = view({ canCompose: false, compositionBlockedReason: "x", preflight: { status: "BLOCKED", issues: [{ code: "MISSING_REQUIRED", message: "Falta dado obrigatório" }] } });
    const out = html();
    expect(out).toContain("Falta dado obrigatório");
    expect(out).toMatch(/aria-expanded="true" aria-controls="dfd-complementos"/);
    expect(out).not.toContain("Elaborar minuta pelo modelo");
  });
  it("dados mais recentes que a minuta são avisados; nada é recomposto sozinho", () => {
    const draft = { id: "d", title: "DFD", content: "x", contentHash: "a".repeat(64), status: "rascunho", composedByTemplate: true };
    h.view = view({ draft, review: { status: "BLOCKED", issues: [{ code: "SOURCE_CHANGED", message: "m" }], unresolvedMarkers: 2 } });
    expect(html()).toContain("dfd-source-changed");
    expect(html()).toContain("2 trecho(s) [REVISAR] no texto");
    h.view = view({ draft, review: { status: "VALID", issues: [], unresolvedMarkers: 0 } });
    expect(html()).not.toContain("dfd-source-changed");
  });
  it("LICIGOV-FAST MINUTA PRIMEIRO — a Pesquisa de Preços usa a mesma ordem: elaborar, minuta e só depois citações e pendências, recolhidas", () => {
    const draft = { id: "d", title: "Relatório", content: "Texto da minuta sintética", contentHash: "a".repeat(64), status: "rascunho", composedByTemplate: true };
    h.view = view({ draft, references: [{ kind: "DFD", required: true, current: null }] });
    const out = html("pesquisa_precos");
    const order = ["Recompor minuta pelo modelo", "Texto da minuta sintética", "Documentos citados (1)", "Complementar informações (6 pendentes)"].map((t) => out.indexOf(t));
    expect(order.every((x) => x > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(out).toMatch(/aria-expanded="false" aria-controls="pesquisa_precos-complementos"/);
    expect(out).toMatch(/aria-expanded="false" aria-controls="pesquisa_precos-documentos-citados"/);
    expect(out).toContain('data-testid="bound-template-capture-pesquisa_precos"');
    expect(out).not.toContain("bound-template-gaps");
  });
  it("versão oficial disponível e não escolhida: o bloco das citações vem aberto (a escolha é da pessoa)", () => {
    h.view = view({ references: [{ kind: "DFD", required: true, current: { documentId: "o1", version: 1, contentHash: "b".repeat(64), title: "DFD oficial" } }] });
    expect(html("etp")).toMatch(/aria-expanded="true" aria-controls="etp-documentos-citados"/);
  });
  it.each(["etp", "tr"] as const)("LICIGOV-FAST-PROCUREMENT-01 — %s usa a mesma apresentação do DFD: contagem única, sem caixa longa de lacunas", (kind) => {
    const out = html(kind);
    expect(out.indexOf("Elaborar minuta pelo modelo")).toBeLessThan(out.indexOf("Complementar informações (6 pendentes)"));
    expect(out).toContain(`data-testid="${kind}-complements" data-total="6"`);
    expect(out).toContain(`data-testid="bound-template-capture-${kind}"`);
    expect(out).toContain(`Propostas da IA para o ${kind.toUpperCase()}`);
    expect(out).not.toContain("bound-template-gaps");
    expect(out).not.toContain("itemsQuantity");
  });
  it("decisão que falta para elaborar aparece pelo nome, com o campo aberto; texto já registrado é oferecido, nunca preenchido", () => {
    const choice = { ...field("decisao.x", "Contratações correlatas"), type: "boolean" };
    const reuse = { ...field("etp.descricaoNecessidade", "Descrição da necessidade"), suggestedValue: "Texto sintético do DFD.", suggestedFrom: "justificativa da necessidade, no DFD" };
    h.view = view({ canCompose: false, preflight: { status: "BLOCKED", issues: [{ code: "CHOICE_NOT_EXACTLY_ONE", message: "grupo excludente g (exactly-one): 0 ramo(s)" }] }, governed: { catalogVersion: "c", processRecordRevision: 0, currentBySource: {}, blockingFields: [choice, reuse] } });
    const out = html("etp");
    expect(out).toContain("Falta uma decisão para elaborar a minuta: Contratações correlatas.");
    expect(out).not.toContain("grupo excludente");
    expect(out).toContain("Informar o que falta para elaborar (2 pendentes)");
    expect(out).toMatch(/aria-expanded="true" aria-controls="etp-complementos"/);
    expect(out).toContain("Já registrado (justificativa da necessidade, no DFD): “Texto sintético do DFD.”");
    expect(out).toMatch(/<textarea[^>]*data-field="etp.descricaoNecessidade"[^>]*><\/textarea>/);
  });
  it("texto diferente do documento anterior: mostra os dois, recolhido, sem trocar", () => {
    const f = { ...field("etp.descricaoNecessidade", "Descrição da necessidade"), currentValue: "Texto atual do ETP.", suggestedValue: "Texto corrigido do DFD.", suggestedFrom: "justificativa da necessidade, no DFD" };
    h.view = view({ textDivergences: { catalogVersion: "c", processRecordRevision: 1, currentBySource: {}, blockingFields: [f] } });
    const out = html("etp");
    expect(out).toContain("Texto diferente do documento anterior (1)");
    expect(out).toMatch(/aria-expanded="false" aria-controls="etp-divergencias"/);
    expect(out).toMatch(/<textarea[^>]*>Texto atual do ETP\.<\/textarea>/);
    expect(out).toContain("Texto corrigido do DFD.");
  });
  it("pendência com origem própria aparece agrupada pelo lugar em que se resolve", () => {
    h.view = view({ governed: { catalogVersion: "c", processRecordRevision: 0, currentBySource: {}, blockingFields: [], elsewhere: { "contratacao.a": { label: "Prazo de entrega", where: "Em outro lugar" }, "contratacao.b": { label: "Local de entrega", where: "Em outro lugar" } } }, preflight: { status: "READY_FOR_COMPOSITION", missingValues: ["contratacao.a", "contratacao.b"], pendingDecisions: [], missingTableCells: [] } });
    const out = html("tr");
    expect(out).toContain("Em outro lugar: Prazo de entrega; Local de entrega.");
    expect(out).toContain("(2 pendentes)");
    expect(out).not.toContain("Registrar dados");
  });
});

describe("documento original importado", () => {
  const s = (importType: string, name: string, promoted = true) => ({ id: name.length, importType, status: "approved", sourceFileName: name, sourceSize: 1, checksumPrefix: "abc123", createdAt: "2026-12-20T12:00:00Z", finishedAt: null, uploadedBy: { userId: 1, name: "Sintético" }, approval: null, promotion: promoted ? { userId: 1, name: "Sintético", at: null, researchId: null, status: null } : null });
  const files = () => renderToStaticMarkup(createElement(DfdSourceFiles, { processId: "p1" }));
  it("mostra só os arquivos do DFD; sem registro não mostra nada", () => {
    h.sessions = [];
    expect(files()).toBe("");
    h.sessions = [s("document_dfd", "oficio-sintetico.docx"), s("price_research", "cotacao.pdf"), s("document_dfd", "envio-interrompido.pdf", false)];
    expect(files()).toContain("oficio-sintetico.docx");
    expect(files()).not.toContain("cotacao.pdf");
    expect(files()).not.toContain("envio-interrompido.pdf");
  });
});

describe("dfdDraftView", () => {
  it("ações assistidas só na estrutura em que a seção 2 é a justificativa", () => {
    expect(supportsAssistedSections(buildDFDDraft("Objeto sintético"))).toBe(true);
    expect(supportsAssistedSections("## 1. FUNDAMENTO\n## 2. OBJETO DA DEMANDA\n## 3. JUSTIFICATIVA DA NECESSIDADE")).toBe(false);
    expect(supportsAssistedSections("texto livre")).toBe(true);
  });
  it("leitura troca só o marcador da data de emissão; [REVISAR] continua visível", () => {
    expect(dfdReadingText("Data [[SYSTEM_LATE_BOUND:documento.dataEmissao]] [REVISAR: prazo]")).toBe("Data (data preenchida na emissão) [REVISAR: prazo]");
  });
  it("linhas consecutivas não se juntam na leitura; tabela, lista e título ficam como estão", () => {
    expect(dfdReadingText("## 1. T\nObjeto: X\nSetor: Y\n\n| a | b |\n|---|---|\n- i\n- j")).toBe("## 1. T\nObjeto: X  \nSetor: Y\n\n| a | b |\n|---|---|\n- i\n- j");
  });
  it("pendência sem campo na tela é contada e indicada", () => {
    expect(dfdPendingSummary([{ name: "a", label: "A" }], { missingValues: ["a", "politica.y"], pendingDecisions: [], missingTableCells: ["q.t.c1", "q.t.c2"] })).toMatchObject({ total: 3, fields: ["A"], elsewhere: [{ label: "Y", where: "Perfil de Licitações do órgão" }, { where: null }] });
    expect(dfdPendingSummary([], null).total).toBe(0);
    expect(dfdPendingSummary([], null, { "politica.x": { label: "Política", where: "No Perfil" } })).toMatchObject({ total: 1, elsewhere: [{ label: "Política", where: "No Perfil" }] });
    expect(shortFieldLabel("Nome (observação)")).toBe("Nome");
  });
});
