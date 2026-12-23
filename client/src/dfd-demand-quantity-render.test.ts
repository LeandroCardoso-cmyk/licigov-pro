/** DFD-ITEMS-CONTEXT-REUSE-01 — aviso de origem da quantidade do DFD (SSR estático; sem navegador). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;
const role = vi.hoisted(() => ({ manager: true }));

vi.mock("./lib/trpc", () => ({ trpc: { institutionalTemplates: { governed: { recordProcessFields: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) } } } } }));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: () => role.manager }) }));

import DemandQuantityNotice, { type DemandQuantityNoticeView } from "./components/procurement/DemandQuantityNotice";

const base: DemandQuantityNoticeView = { status: "REUSED", itemsText: null, recordedText: null, itemCount: 2, incomplete: [], draftOutdated: false, useItems: null };
const html = (v: Partial<DemandQuantityNoticeView>) => renderToStaticMarkup(createElement(DemandQuantityNotice, { processId: "p1", view: { ...base, ...v }, onRecorded: () => undefined }));
const TEXT = "1) Papel sulfite: 120 resma; 2) Caneta azul: 300 un";

describe("DemandQuantityNotice", () => {
  beforeEach(() => { role.manager = true; });
  it("mostra a relação reaproveitada por item e só pede para recompor quando a minuta está desatualizada", () => {
    expect(html({ itemsText: TEXT })).toContain(TEXT);
    expect(html({ itemsText: TEXT })).not.toContain("Recomponha");
    expect(html({ itemsText: TEXT, draftOutdated: true })).toContain("Recomponha a minuta");
  });
  it("sem itens ou com itens incompletos: orienta a origem, sem inventar valor", () => {
    expect(html({ status: "NO_ITEMS", itemCount: 0 })).toContain("ainda não tem Itens da contratação");
    expect(html({ status: "INCOMPLETE", incomplete: ["Caneta azul"] })).toContain("(1 de 2): Caneta azul");
    expect(html({ status: "TOO_LONG", itemCount: 900 })).toContain("900 itens");
  });
  it("divergência: mostra os dois valores; a troca é botão explícito, só para gestor", () => {
    const v = { status: "RECORDED_DIFFERENT" as const, itemsText: TEXT, recordedText: "cerca de 100 resmas", useItems: { catalogVersion: "c", processRecordRevision: 2, fields: {} } };
    expect(html(v)).toContain("cerca de 100 resmas");
    expect(html(v)).toContain(TEXT);
    expect(html(v)).toContain("Usar os Itens da contratação no DFD</button>");
    role.manager = false;
    expect(html(v)).not.toContain("<button");
    expect(html(v)).toContain("cabe a gestor(a)");
  });
});
