/**
 * MODEL-ONBOARDING-FAST-01-FIX (P1-MO-01) — painel com seleção RESIDUAL já em estado (o cenário real: a pessoa selecionou, adotou e o plano
 * foi atualizado sem recarga). O estado inicial `selected` é semeado (SSR não executa efeitos), simulando a seleção anterior à adoção.
 * Renderização real (react-dom/server) com tRPC mockado; sem navegador — E2E visual permanece NOT_VERIFIED.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const st = vi.hoisted(() => ({
  seed: null as string[] | null,
  plan: { data: [] as unknown[], isLoading: false },
  batchInputs: [] as unknown[],
  buttons: [] as { text: string; disabled: boolean; onClick?: () => void }[],
}));
vi.mock("react", async (orig) => {
  const R = await orig<typeof import("react")>();
  let seeded = false;
  // 1ª chamada `useState(null)` do painel = `selected`: semeia a seleção residual; demais chamadas intactas.
  const useState = ((init: unknown) => {
    if (init === null && !seeded) { seeded = true; return R.useState(st.seed as never); }
    return R.useState(init as never);
  }) as typeof R.useState;
  const reset = () => { seeded = false; };
  (globalThis as { __resetSeed?: () => void }).__resetSeed = reset;
  return { ...R, default: { ...R, useState }, useState };
});
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ institutionalTemplates: { derivation: { adoptionPlan: { invalidate: async () => {} } }, catalog: { list: { invalidate: async () => {} } } } }),
    procurementProcess: { licitacoesProfile: { useQuery: () => ({ data: undefined }) } },
    institutionalTemplates: {
      derivation: {
        adoptionPlan: { useQuery: () => st.plan },
        deriveBatch: { useMutation: () => ({ mutateAsync: async (i: unknown) => { st.batchInputs.push(i); return []; }, isPending: false }) },
      },
    },
  },
}));
vi.mock("@/components/ui/button", async () => {
  const { createElement } = await vi.importActual<typeof import("react")>("react");
  return {
    Button: ({ children, disabled, onClick }: { children?: unknown; disabled?: boolean; onClick?: () => void }) => {
      st.buttons.push({ text: Array.isArray(children) ? children.join("") : String(children ?? ""), disabled: !!disabled, onClick });
      return createElement("button", { disabled }, children as never);
    },
  };
});
vi.mock("wouter", async () => {
  const { createElement } = await vi.importActual<typeof import("react")>("react");
  return { Link: ({ children }: { children?: unknown }) => createElement("a", null, children as never) };
});

import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
(globalThis as { React?: typeof React }).React = React;
import { AdoptionPlanPanel } from "./AdoptionPlanPanel";
import type { AdoptionPlanItemView } from "@/lib/adoptionPlanView";

const item = (key: string, over: Partial<AdoptionPlanItemView> = {}): AdoptionPlanItemView => ({
  package: { modelKey: key, displayName: `Modelo ${key}`, documentKind: "contrato", version: "1.0.1-draft", declaredScope: {}, legalReviewStatus: "PENDING" },
  state: "NOT_ADOPTED", action: "DERIVE", adopted: [], notes: [], ...over,
});
const adopted = (key: string) => item(key, { state: "ADOPTED_CURRENT", action: "NONE", adopted: [{ identityId: "ti1", slug: "s" } as never] });
const render = (onUse: (k: string[]) => void) => {
  (globalThis as { __resetSeed?: () => void }).__resetSeed?.();
  return renderToStaticMarkup(createElement(AdoptionPlanPanel, { onUseSelected: onUse }));
};
const btn = (prefix: string) => st.buttons.find((b) => b.text.startsWith(prefix));

beforeEach(() => { st.seed = null; st.batchInputs = []; st.buttons = []; st.plan = { data: [], isLoading: false }; });

describe("P1-MO-01 — painel após adoção sem recarga", () => {
  it("seleção residual do modelo agora adotado: 0 selecionado(s), ações desabilitadas, handlers inertes", () => {
    st.seed = ["K"];
    st.plan = { data: [adopted("K")], isLoading: false };
    const opened: string[][] = [];
    const html = render((k) => opened.push(k));
    expect(html).toContain("Usar 0 modelo(s) selecionado(s)");
    expect(html).toContain("Preparar 0 modelo(s) como rascunho");
    expect(btn("Usar ")?.disabled).toBe(true);
    expect(btn("Preparar ")?.disabled).toBe(true);
    btn("Usar ")?.onClick?.(); btn("Preparar ")?.onClick?.();
    expect(opened).toEqual([]);
    expect(st.batchInputs).toEqual([]);
  });

  it("seleção parcial: o adotado sai, a escolha manual ainda válida fica e só ela segue para o resumo e o lote", async () => {
    st.seed = ["K", "B"];
    st.plan = { data: [adopted("K"), item("B")], isLoading: false };
    const opened: string[][] = [];
    const html = render((k) => opened.push(k));
    expect(html).toContain("Usar 1 modelo(s) selecionado(s)");
    expect(html).toContain("Preparar 1 modelo(s) como rascunho");
    expect(btn("Usar ")?.disabled).toBe(false);
    btn("Usar ")?.onClick?.();
    expect(opened).toEqual([["B"]]);
    await (btn("Preparar ")?.onClick as (() => Promise<void>) | undefined)?.();
    expect((st.batchInputs[0] as { modelKeys: string[] }).modelKeys).toEqual(["B"]);
  });

  it("sem mudança no plano a seleção manual é preservada integralmente", () => {
    st.seed = ["B", "C"];
    st.plan = { data: [item("B"), item("C")], isLoading: false };
    expect(render(() => {})).toContain("Usar 2 modelo(s) selecionado(s)");
  });
});
