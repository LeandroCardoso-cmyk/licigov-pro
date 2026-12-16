/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03) — quadro da forma de adjudicação: pendente × registrada, sugestão factual separada da decisão,
 * uma única ação ("Registrar forma de adjudicação"). Renderização estática; tRPC simulado; dados sintéticos.
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("../../lib/trpc", () => {
  const utils = new Proxy({}, { get: () => new Proxy({}, { get: () => ({ invalidate: () => Promise.resolve() }) }) });
  return {
    trpc: {
      useUtils: () => utils,
      procurementProcess: {
        adjudicationForm: { useQuery: () => ({ data: state.data }) },
        recordAdjudicationForm: { useMutation: () => ({ mutateAsync: async () => ({ recorded: true }), isPending: false }) },
      },
    },
  };
});

import AdjudicationFormCard from "./AdjudicationFormCard";
(globalThis as unknown as { React: typeof React }).React = React;
const render = () => renderToStaticMarkup(createElement(AdjudicationFormCard, { processId: "p1" }));
const sel = (over: Record<string, unknown> = {}) => ({ form: null, valueHash: null, actorUserId: null, updatedAt: null, conflict: false, ...over });

describe("AdjudicationFormCard", () => {
  it("pendente: diz que não foi confirmada e mostra a SUGESTÃO pela estrutura, separada da decisão", () => {
    state.data = { selection: sel(), suggestion: { form: "item", reason: "nenhum item está agrupado em lote" } };
    const html = render();
    expect(html).toContain("Pendente: ainda não confirmada");
    expect(html).toContain("Sugestão pela estrutura atual dos itens: <strong>por item</strong>");
    expect(html).toContain("Registrar forma de adjudicação");
    expect(html).not.toMatch(/Confirmo|declaro|autoridade/i);              // LICIGOV-FAST: sem declaração artificial
  });
  it("registrada: mostra a decisão vigente; a sugestão continua informativa", () => {
    state.data = { selection: sel({ form: "lote", valueHash: "a".repeat(16), actorUserId: 7, updatedAt: "2026-12-16T12:00:00.000Z" }), suggestion: { form: "lote", reason: "todos os itens estão agrupados em lotes" } };
    const html = render();
    expect(html).toContain("Registrada: <strong>por lote (grupo)</strong>");
    expect(html).not.toContain("Pendente");
  });
  it("conflito de registros: pede nova confirmação, nada é escolhido", () => {
    state.data = { selection: sel({ conflict: true }), suggestion: { form: null, reason: "o processo ainda não tem Itens da contratação" } };
    expect(render()).toContain("Registros divergentes");
  });
});
