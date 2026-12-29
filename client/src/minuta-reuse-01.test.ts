/** MINUTA-REUSE-01 — telas: revisão consolidada, confirmação única dos padrões do Perfil e orientação do cadastro. Render puro; nenhuma chamada. */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("./lib/trpc", () => ({ trpc: {} }));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: () => true, hasRole: () => true }) }));
(globalThis as { React?: typeof React }).React = React;

import IdentityFieldHint from "./components/IdentityFieldHint";
import ProfileDefaultsConfirmation, { profileDefaultsDecision } from "./components/procurement/ProfileDefaultsConfirmation";
import { ProcessReviewList, type ProcessReviewData, type ReviewRowView } from "./components/procurement/ProcessReviewPanel";
import type { PendingItem } from "./lib/editalPreparation";

const row = (over: Partial<ReviewRowView>): ReviewRowView => ({ key: "k", label: "Informação", state: "PENDENCIA", open: true, value: null, origin: null, documents: [{ kind: "dfd", occurrences: 1 }], action: null, ...over });
const data = (rows: ReviewRowView[]): ProcessReviewData => ({
  documents: [{ kind: "dfd", label: "DFD", status: "MINUTA", occurrences: 2 }, { kind: "tr", label: "TR", status: "EMITIDO", occurrences: 0 }], rows,
  summary: { information: rows.filter((r) => r.open).length, occurrences: 3, recovered: rows.filter((r) => !r.open).length }, processRecordRevision: 1,
});
const review = (rows: ReviewRowView[], canKeep = true) => renderToStaticMarkup(createElement(ProcessReviewList, { data: data(rows), canKeep, onOpenStage: () => undefined }));

describe("revisão do processo", () => {
  it("uma linha por informação, com estado, valor, origem, documentos e ação", () => {
    const html = review([
      row({ key: "a", label: "Unidade requisitante", documents: [{ kind: "dfd", occurrences: 1 }, { kind: "etp", occurrences: 2 }], action: { kind: "registrar", where: "Em “Unidade requisitante”", document: "dfd" } }),
      row({ key: "b", label: "Modo de disputa", state: "RECUPERADO", value: "Aberto", origin: "Perfil de Licitações do órgão" }),
      row({ key: "c", label: "Justificativa", state: "SUGESTAO_IA", value: "Texto sintético" }), row({ key: "d", label: "Trecho do modelo", state: "TEXTO_DO_MODELO" }),
    ]);
    expect(html.match(/data-information=/g)).toHaveLength(4);
    for (const t of ["DFD, ETP (2 trechos)", "Abrir DFD", "Origem: Perfil de Licitações do órgão", "Pendente", "a confirmar", "Sugestão da IA", "Texto do modelo", "emitido, não muda"]) expect(html).toContain(t);
  });
  it("cadastro inválido leva às Configurações; manter valor só para quem tem alçada", () => {
    const rows = [row({ key: "cnpj", action: { kind: "corrigir_cadastro", where: "Corrija em Configurações do órgão." } }), row({ key: "p", action: { kind: "conferir_fonte", where: "O documento importado mudou.", catalogVersion: "c" } })];
    expect(review(rows)).toContain("Conferi: manter o valor");
    expect(review(rows)).toContain("Abrir Configurações do órgão");
    expect(review(rows, false)).not.toContain("Conferi: manter o valor");
  });
});

const item = (name: string, type: string, displayValue: unknown): PendingItem => ({ field: { name, type, description: name, displayValue, path: name, status: "ORG_DEFAULT" }, section: { source: "PROCESS" } }) as unknown as PendingItem;
const ITEMS = [item("Modo de disputa", "string", "Aberto"), item("Horário de abertura", "string", "09:00")];

describe("padrões do Perfil", () => {
  it("uma ação confirma todos; ajuste e recusa entram na mesma decisão", () => {
    expect(profileDefaultsDecision(ITEMS, {}, {})).toEqual({ values: { "Modo de disputa": "Aberto", "Horário de abertura": "09:00" }, rejected: [], errors: {} });
    expect(profileDefaultsDecision(ITEMS, { "Horário de abertura": "10:00" } as never, { "Modo de disputa": true })).toEqual({ values: { "Horário de abertura": "10:00" }, rejected: ["Modo de disputa"], errors: {} });
    expect(Object.keys(profileDefaultsDecision(ITEMS, { "Horário de abertura": "" } as never, {}).errors)).toEqual(["Horário de abertura"]);
  });
  it("um único botão, valores visíveis e identificados como sugestão; sem alçada não há botão", () => {
    const html = (canConfirm: boolean) => renderToStaticMarkup(createElement(ProfileDefaultsConfirmation, { items: ITEMS, canConfirm, busy: false, notice: null, onConfirm: () => undefined }));
    expect(html(true).match(/Confirmar 2 padrões neste processo/g)).toHaveLength(1);
    expect(html(true)).toContain("como sugestão");
    expect(html(true)).toContain("09:00");
    expect(html(false)).not.toContain("Confirmar 2 padrões");
    expect(html(false)).toContain("cabe a gestor(a)");
  });
});

describe("cadastro do órgão", () => {
  const hint = (value: string, saved?: string) => renderToStaticMarkup(createElement(IdentityFieldHint, { id: "x", field: "cnpj", value, saved }));
  it("distingue valor novo inválido de cadastro antigo; vazio e válido não acusam erro", () => {
    expect(hint("123")).toContain('data-identity-issue="novo"');
    expect(hint("123", "123")).toContain('data-identity-issue="cadastro"');
    expect(hint("123")).toContain("por exemplo");
    for (const v of ["", "11.222.333/0001-81"]) expect(hint(v)).not.toContain("data-identity-issue");
  });
});
