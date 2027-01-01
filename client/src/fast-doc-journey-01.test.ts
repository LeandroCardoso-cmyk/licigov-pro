/** LICIGOV-FAST-DOC-JOURNEY-01 — mesa da minuta, aviso de desatualização, pendências, Perfil por seções e próxima ação (SSR estático; sem navegador). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;
const state = vi.hoisted(() => ({ currency: null as unknown, review: null as unknown, roles: [] as string[] }));
vi.mock("./lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    procurementProcess: {
      documentCurrency: { useQuery: () => ({ data: state.currency ? [state.currency] : undefined, error: null, isLoading: false }) },
      processReview: { useQuery: () => ({ data: state.review, error: null, isLoading: false }) },
    },
    institutionalTemplates: { governed: { keepAfterSourceChange: { useMutation: () => ({ isPending: false }) }, recordProcessFields: { useMutation: () => ({ isPending: false }) } } },
  },
}));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasRole: (r: string) => state.roles.includes(r), hasInstitutionalRole: (r: string) => state.roles.includes(r) }) }));

import DocumentWorkbench from "./components/procurement/DocumentWorkbench";
import DemandQuantityNotice, { type DemandQuantityNoticeView } from "./components/procurement/DemandQuantityNotice";
import { PriceReviewView } from "./components/procurement/PriceResearchReviewNotes";
import { itemsNextStep } from "./components/procurement/procurementItemsView";
import type { ReviewRowView } from "./components/procurement/ProcessReviewPanel";
import { currencyChip, exportCurrencyNote, markerRangesFor, snapshotExportNote, type DocumentCurrencyView } from "./lib/documentWorkbench";
import { trPinForUpdate, type TrDraftCandidateView } from "./lib/editalTemplateBridge";
import { initialProfileSection, PROFILE_SECTIONS, sectionOfField } from "./lib/licitacoesProfileSections";

const currency = (over: Partial<DocumentCurrencyView> = {}): DocumentCurrencyView => ({
  kind: "edital", label: "Edital", state: "OUTDATED", revision: 3, contentHash: "h", updatedAt: null, composedByTemplate: true, humanEdited: false,
  changes: [{ key: "preliminary:TR", label: "Termo de Referência (minuta)" }], changedExcerpts: ["Almoxarifado Central Fictício, sala 2"], suggestions: null, updateFirst: null, reason: null,
  base: { document: "tr", label: "Termo de Referência", usedRevision: 1, currentRevision: 2, stale: true, changedExcerpts: [] }, ...over,
});
const row = (over: Partial<ReviewRowView> = {}): ReviewRowView => ({
  key: "contratacao.prazo", label: "Prazo de entrega", state: "PENDENCIA", open: true, value: null, origin: null,
  documents: [{ kind: "edital", occurrences: 2 }, { kind: "tr", occurrences: 1 }], action: { kind: "registrar", document: "tr", where: "Informe no TR" }, ...over,
} as unknown as ReviewRowView);
const bench = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(DocumentWorkbench, {
  kind: "edital", processId: "p1", title: "Edital", status: "Minuta", draftHash: "h", update: { run: () => undefined, busy: false }, minuta: createElement("div", null, "TEXTO_DA_MINUTA"), onOpenStage: () => undefined,
  children: createElement("div", null, "FERRAMENTAS"), ...over,
} as never));

describe("mesa da minuta", () => {
  beforeEach(() => { state.currency = currency(); state.review = { rows: [row()], documents: [{ kind: "edital", status: "OK" }], processRecordRevision: 1 }; state.roles = ["operator"]; });

  it("situação, versão e aviso com atualização em um clique vêm antes do texto; as ferramentas, depois", () => {
    const html = bench();
    const at = ["Versão 3", "Esta minuta está desatualizada", "Atualizar minuta com fontes atuais", "TEXTO_DA_MINUTA", "Pendências desta minuta", "FERRAMENTAS"].map((t) => html.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html).toContain("sala 2");
  });
  it("uma informação aparece uma vez, com os documentos afetados e o número de trechos", () => {
    const html = bench();
    expect(html.match(/data-information=/g)).toHaveLength(1);
    expect(html).toContain("1 informação em 2 trechos");
    expect(html).toContain("Também vale para TR");
  });
  it("atual: sem aviso; leitura indisponível nunca é mostrada como atual", () => {
    state.currency = currency({ state: "CURRENT", changes: [], base: null });
    expect(bench()).not.toContain("document-outdated");
    expect(currencyChip(currency({ state: "NOT_VERIFIABLE" }))).toMatchObject({ tone: "neutral", label: "Atualidade não verificada" });
  });
  it("registro novo que não muda o texto: avisa que é preciso atualizar antes de emitir, sem alarme e sem dizer que está tudo atual", () => {
    state.currency = currency({ state: "CURRENT", changes: [], base: null, unaffectedBy: [{ key: "source:process", label: "Dados registrados no processo" }] });
    const html = bench();
    expect(html).toContain("document-new-records");
    expect(html).toContain("Atualize a minuta antes de emitir");
    expect(html).not.toContain("Atual com as fontes");
    expect(html).not.toContain("document-outdated");
    expect(bench({ update: null })).not.toContain("update-minuta");
    // Sugestão que sairia do texto é avisada também aqui, sem afirmar que nada muda.
    state.currency = currency({ state: "CURRENT", changes: [], base: null, unaffectedBy: [{ key: "source:process", label: "Dados registrados no processo" }], suggestions: { executionId: "e", count: 2, reusable: false, reason: null } });
    expect(bench()).toContain("2 sugestões da IA ainda não conferidas saem");
    expect(bench()).not.toContain("não muda este texto");
    expect(bench({ update: { run: () => undefined, busy: true, blocked: "Escolha o TR." } })).toContain("Escolha o TR.");
  });
  it("nome de uma palavra não leva ao trecho de outra informação", () => {
    const at = (text: string) => markerRangesFor(text, { key: "x", label: "Prazo", value: null });
    expect(at("[REVISAR: prazo de entrega]")).toEqual([]);
    expect(at("[REVISAR: Prazo não informado]")).toHaveLength(1);
  });
  it("quem só visualiza vê o aviso sem a ação; TR também desatualizado vem primeiro", () => {
    expect(bench({ update: null })).not.toContain("Atualizar minuta com fontes atuais");
    state.currency = currency({ updateFirst: "tr" });
    expect(bench()).toMatch(/Atualize antes TR.*Abrir TR/s);
  });
  it("sugestão que sai do texto e edição humana são avisadas antes", () => {
    state.currency = currency({ humanEdited: true, suggestions: { executionId: "e", count: 2, reusable: false, reason: "a importação está desligada" } });
    const html = bench();
    expect(html).toContain("2 sugestões da IA ainda não conferidas saem do texto, porque a importação está desligada");
    expect(html).toContain("a atualização pede a sua confirmação");
  });
  it("observações de leitura ao lado do texto, com o caminho para resolver", () => {
    state.currency = currency({ notes: [{ code: "REMISSAO_PENDENTE", text: "O texto remete ao ETP.", excerpt: "conforme o ETP", document: "etp" }] });
    expect(bench()).toMatch(/Ao ler o texto.*O texto remete ao ETP\..*Abrir ETP/s);
  });
  it("sem minuta não há painel de pendências", () => { expect(bench({ draftHash: null })).not.toContain("Pendências desta minuta"); });
});

describe("regras de tela", () => {
  it("avisos antes de baixar", () => {
    expect(exportCurrencyNote(currency())).toContain("desatualizada");
    expect(exportCurrencyNote(currency({ state: "CURRENT" }))).toBeNull();
    expect(snapshotExportNote(1, 3, currency({ state: "CURRENT" }))).toContain("versão 1, anterior à vigente (3)");
    expect(snapshotExportNote(3, 3, currency({ state: "CURRENT" }))).toBeNull();
  });
  it("trecho localizado pelo nome da informação; sem correspondência nada é adivinhado", () => {
    const text = "a [REVISAR: Prazo de entrega não informado] b [REVISAR: Foro não informado]";
    expect(markerRangesFor(text, row()).map((r) => text.slice(r.start, r.end))).toEqual(["[REVISAR: Prazo de entrega não informado]"]);
    expect(markerRangesFor(text, row({ label: "Garantia" }))).toEqual([]);
  });
  it("atualização do Edital só troca a minuta do MESMO TR, e nunca quando já há TR oficial", () => {
    const draft = { documentId: "d1", revision: 2, contentHash: "b".repeat(64) } as unknown as TrDraftCandidateView;
    const composed = { documentId: "d1", revision: 1, contentHash: "a".repeat(64) } as never;
    expect(trPinForUpdate([], draft, composed)).toMatchObject({ documentId: "d1", revision: 2 });
    expect(trPinForUpdate([{ documentId: "of" } as never], draft, composed)).toBeNull();
    expect(trPinForUpdate([], { ...draft, documentId: "d2" } as never, composed)).toBeNull();
    expect(trPinForUpdate([], draft, null)).toBeNull();
  });
  it("próxima ação dos itens: aprovar antes de preparar; rejeitar tudo e falta de cotação têm caminhos diferentes", () => {
    const e = { intelligentItemCount: 2, itemNotApprovedCount: 2, manualUnreviewedCount: 0, rejectedCount: 0, legacyOrUnlinkedCount: 0 };
    const step = (over: object) => itemsNextStep({ itemCount: 0, priceResearchItems: 0, sessionsPending: 0, eligibility: e, ...over });
    expect(step({})).toMatchObject({ action: { stage: "items" } });
    expect(step({ sessionsPending: 1, eligibility: null })).toMatchObject({ action: { stage: "price" } });
    expect(step({ eligibility: { ...e, itemNotApprovedCount: 0, rejectedCount: 2 } })!.text).toContain("rejeitados");
    expect(step({ itemCount: 3, eligibility: { ...e, itemNotApprovedCount: 0 } })).toBeNull();
  });
  it("Perfil: todo campo cai em uma seção conhecida; a seção inicial é a pedida ou a primeira com pendência", () => {
    const ids = PROFILE_SECTIONS.map((s) => s.id);
    for (const name of ["instituicao.foro", "sancoes.multa", "contratacao.prazoPagamento", "julgamento.criterio", "campo.novo"]) expect(ids).toContain(sectionOfField({ name, type: "text" }));
    expect(sectionOfField({ name: "x.y", type: "duration" })).toBe("prazos");
    expect(initialProfileSection("?secao=parametros", { prazos: 2 })).toBe("parametros");
    expect(initialProfileSection("?secao=invalida", { prazos: 2 })).toBe("prazos");
  });
  it("Pesquisa: quadro vazio explicado", () => {
    const html = renderToStaticMarkup(createElement(PriceReviewView, { view: { registered: 5, listed: 0, notes: [{ code: "FORA", text: "5 cotações ficam fora." }] } }));
    expect(html).toContain("nenhuma das 5 cotações cadastradas pôde entrar");
  });
});

describe("quantidades do ofício na tela", () => {
  const view: DemandQuantityNoticeView = {
    status: "NO_ITEMS", itemsText: null, recordedText: null, itemCount: 0, incomplete: [], draftOutdated: false, useItems: null,
    document: { fileName: "oficio.docx", text: "1) Papel: 240 Resma", rows: [1], divergent: [], record: { catalogVersion: "v", processRecordRevision: 1, path: "dfd.q", fields: {} } },
  };
  const html = (v = view) => renderToStaticMarkup(createElement(DemandQuantityNotice, { processId: "p1", view: v, onRecorded: () => undefined }));
  it("gestor confere, ajusta e registra; os demais só veem", () => {
    state.roles = ["manager"];
    expect(html()).toMatch(/oficio\.docx.*<textarea.*240 Resma.*Registrar estas quantidades no DFD/s);
    expect(html()).not.toContain("ainda não tem Itens da contratação");
    state.roles = ["operator"];
    expect(html()).not.toContain("<textarea");
    expect(html()).toContain("O registro cabe a gestor(a)");
  });
  it("divergência mostra os dois valores e não oferece troca automática", () => {
    state.roles = ["manager"];
    const out = html({ ...view, status: "REUSED", itemsText: "Papel: 200 Resma", document: { ...view.document!, record: null, divergent: [{ description: "Papel", demand: "240 Resma", items: "200 Resma" }] } });
    expect(out).toContain("Papel: 240 Resma no documento; 200 Resma nos itens");
    expect(out).not.toContain("<button");
  });
});
