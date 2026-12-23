/** LICIGOV-FAST-DFD-AI-BRIDGE-01 — conferência das propostas do DFD: apresentação (SSR estático) e regras puras. Dados sintéticos. */
import { describe, it, expect, vi } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;
const h = vi.hoisted(() => ({ manager: true }));
vi.mock("./lib/trpc", () => {
  const mutation = () => ({ mutateAsync: async () => ({}), isPending: false });
  return { trpc: { useUtils: () => ({}), procurementProcess: { proposeDFDFields: { useMutation: mutation } }, institutionalTemplates: { governed: { recordProcessFields: { useMutation: mutation } } } } };
});
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: () => h.manager, hasRole: () => true }) }));

import DfdAssistedProposals from "./components/procurement/DfdAssistedProposals";
import { acceptedEdits, applicableProposals, proposalNote, sameSource, type DfdProposalSet } from "./components/procurement/dfdProposalView";

const field = (name: string, label: string, type = "text") => ({ name, source: "PROCESS", path: name, label, type });
const PENDING = [field("dfd.a", "Problema a ser resolvido (necessidade)"), field("dfd.b", "Data pretendida", "date"), field("dfd.c", "Grau de prioridade")];
const SET: DfdProposalSet = {
  proposals: [
    { name: "dfd.a", label: "Problema a ser resolvido (necessidade)", kind: "sugestao_redacao", value: "Texto sugerido sintético.", evidence: { origin: "documento", excerpt: "trecho sintético" } },
    { name: "dfd.b", label: "Data pretendida", kind: "fato_extraido", value: "2026-06-30", evidence: { origin: "documento", excerpt: "até 30/06/2026" } },
    { name: "dfd.z", label: "Já resolvido", kind: "fato_extraido", value: "x", evidence: { origin: "documento", excerpt: "x" } },
  ],
  gaps: [{ name: "dfd.c", label: "Grau de prioridade", question: "Qual o grau de prioridade?", mention: "prioridade alta" }],
  divergences: [{ name: "dfd.q", label: "Quantidade e unidade", documentValue: "120 resmas", registeredValue: "100 resma", excerpt: "120 resmas" }],
  registered: [{ label: "Objeto", value: "Objeto sintético" }], warnings: ["Aviso sintético"],
  source: { stagingId: 7, fileName: "oficio-sintetico.docx", status: "pending_review", revision: 1, contentHash: "a".repeat(64) },
  explanation: { executionId: "exec1", promptVersion: "v1" },
};
const governed = { catalogVersion: "c", processRecordRevision: 0, currentBySource: {}, blockingFields: PENDING };
const html = (initial: DfdProposalSet | null) => renderToStaticMarkup(createElement(DfdAssistedProposals, { processId: "p1", governed, onRecorded: () => undefined, onCompose: () => undefined, initial }));

describe("painel de propostas", () => {
  it("antes de pedir: só a ação, sem proposta nem promessa de gravação", () => {
    const out = html(null);
    expect(out).toContain("Propor preenchimento com IA");
    expect(out).toContain("Nada é registrado sem a sua seleção");
    expect(out).not.toContain("checkbox");
  });
  it("evidência, origem, divergência, pergunta e aviso visíveis; nada vem marcado e o registro começa bloqueado", () => {
    const out = html(SET);
    expect(out).toContain("oficio-sintetico.docx (importação ainda não revisada)");
    expect(out).toContain("trecho sintético");
    expect(out).toContain("Sugestão de redação");
    expect(out).toContain("Copiado da fonte");
    expect(out).toContain("no documento, “120 resmas”; no processo, “100 resma”");
    expect(out).toContain("Qual o grau de prioridade?");
    expect(out).toContain("O documento menciona: “prioridade alta”");
    expect(out).toContain("Aviso sintético");
    expect(out).not.toMatch(/checked=""/);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Registrar 0 selecionadas e elaborar minuta/);
    expect(out).not.toContain("dfd.z");
  });
  it("sem papel de gestor: propostas só para leitura", () => {
    h.manager = false;
    const out = html(SET);
    h.manager = true;
    expect(out).toContain("O registro cabe a gestor(a) do órgão");
    expect(out).not.toContain("Registrar 0");
    expect(out).not.toContain("Selecionar todas");
  });
});

describe("dfdProposalView", () => {
  it("só o marcado e ainda pendente é gravado, com o texto da pessoa", () => {
    const items = applicableProposals(SET, PENDING);
    expect(items.map((p) => p.name)).toEqual(["dfd.a", "dfd.b"]);
    expect(acceptedEdits(items, PENDING, {}, {}).fields).toEqual([]);
    const a = acceptedEdits(items, PENDING, { "dfd.a": true, "dfd.b": false, "dfd.z": true }, { "dfd.a": " Texto da pessoa. " });
    expect(a).toMatchObject({ edits: { "dfd.a": "Texto da pessoa." }, edited: ["dfd.a"] });
    expect(a.fields.map((f) => f.name)).toEqual(["dfd.a"]);
    expect(acceptedEdits(items, PENDING, { "dfd.a": true }, { "dfd.a": "  " }).fields).toEqual([]);
    const note = proposalNote(SET, ["dfd.a"], ["dfd.a"]);
    expect(note).toContain("Execução exec1; documento importado 7 rev. 1 (aaaaaaaaaaaa); campos: dfd.a; alterados antes do registro: dfd.a.");
    expect(note).not.toMatch(/confer|revis(ad|ei)|aprov/i);
  });
  it("documento trocado, revisado ou retirado invalida as propostas", () => {
    const cur = { id: 7, revision: 1, contentHash: "a".repeat(64) };
    expect(sameSource(SET, cur)).toBe(true);
    expect(sameSource(SET, { ...cur, revision: 2 })).toBe(false);
    expect(sameSource(SET, { ...cur, id: 8 })).toBe(false);
    expect(sameSource(SET, null)).toBe(false);
    expect(sameSource({ ...SET, source: null }, null)).toBe(true);
  });
});
