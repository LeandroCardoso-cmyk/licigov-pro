/**
 * HOTFIX da prévia documental — ligação das telas: depois que a minuta é recomposta pelo modelo, DFD, ETP e TR releem a prévia E o resumo de
 * emissão (antes só a prévia era relida e a contagem de pendências ficava antiga até recarregar a página). Inclui o caso de resposta perdida.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { click, installMiniDom, type MiniElement } from "@/test/miniDom";
(globalThis as { React?: typeof React }).React = React;

const h = vi.hoisted(() => ({
  invalidated: [] as Array<{ path: string; kind?: string }>,
  compose: vi.fn(),
  data: {} as Record<string, unknown>,
}));

// tRPC simulado por caminho: consultas devolvem `h.data[caminho]`; invalidações ficam registradas.
vi.mock("@/lib/trpc", () => {
  const node = (path: string[]): unknown => new Proxy(() => undefined, {
    get: (_t, prop) => {
      const name = path.join(".");
      if (prop === "useUtils") return () => node([]);
      if (prop === "invalidate") return async (i?: { kind?: string }) => { h.invalidated.push({ path: name, kind: i?.kind }); };
      if (prop === "useQuery") return () => ({ data: h.data[name], isLoading: false, isSuccess: true, isFetching: false, error: null, refetch: async () => undefined });
      if (prop === "useMutation") return () => ({ mutate: vi.fn(), mutateAsync: h.compose, isPending: false, isError: false, isSuccess: false, error: null, reset: vi.fn() });
      return node([...path, String(prop)]);
    },
  });
  return { trpc: node([]) };
});
vi.mock("@/_core/hooks/useProcessPermissions", () => ({ useProcessPermissions: () => ({ canEmit: true, canAuthor: true, loading: false }) }));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: () => true, hasRole: () => true }) }));
vi.mock("@/components/ingestion/DocumentImportPanel", () => ({ DocumentImportPanel: () => null, default: () => null }));
for (const name of ["OfficialPromotionSection", "DfdSourceFiles", "DfdAssistedProposals", "AuthoringSourcesSummary", "TrStructuredParamsSection", "BudgetPendingNotice", "RegenerationConfirmDialog"]) {
  vi.doMock(`@/components/procurement/${name}`, () => ({ default: () => null, [name]: () => null }));
}

let dom: ReturnType<typeof installMiniDom>;
let createRoot: typeof import("react-dom/client").createRoot;
let root: Root;
let el: MiniElement;
beforeAll(async () => { dom = installMiniDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => {
  h.invalidated.length = 0;
  h.compose.mockReset();
  h.data = {
    "procurementProcess.boundTemplateComposition": {
      processId: "p1", model: { status: "BOUND", displayName: "Modelo", revision: 1 }, references: [], governed: null, itemsQuantity: null, draft: null, review: null,
      canCompose: true, compositionBlockedReason: null, preflight: { status: "READY_FOR_COMPOSITION", missingValues: [], pendingDecisions: [], missingTableCells: [], issues: [] },
    },
  };
  el = dom.createContainer();
  root = createRoot(el as unknown as HTMLElement);
});
afterEach(() => act(() => root.unmount()));
afterAll(() => dom.restore());

const SCREENS = {
  dfd: { load: () => import("./DFDWorkspace"), review: "loadDFD" },
  etp: { load: () => import("./ETPWorkspace"), review: "reviewableDraft" },
  tr: { load: () => import("./TRWorkspace"), review: "reviewableDraft" },
} as const;

describe.each(["dfd", "etp", "tr"] as const)("Recomposição pelo modelo — %s", (kind) => {
  const recompose = async () => {
    const { default: Workspace } = await SCREENS[kind].load();
    await act(async () => { root.render(createElement(Workspace as React.ComponentType<{ processId: string }>, { processId: "p1" })); });
    h.invalidated.length = 0;
    await act(async () => { click(el.byTag("button").find((b) => b.textContent === "Elaborar minuta pelo modelo")!); });
    expect(h.compose).toHaveBeenCalledTimes(1);
  };
  const expectReread = () => {
    expect(h.invalidated.some((i) => i.path === `procurementProcess.${SCREENS[kind].review}`)).toBe(true);
    expect(h.invalidated).toContainEqual({ path: "procurementProcess.officialSummary", kind });
  };

  it("sucesso relê a prévia e o resumo de emissão", async () => {
    h.compose.mockResolvedValue({ replayed: false });
    await recompose();
    expectReread();
  });
  it("resposta perdida ou conflito também relê (o servidor pode já ter a versão nova)", async () => {
    h.compose.mockRejectedValue(new Error("Failed to fetch"));
    await recompose();
    expectReread();
  });
});

describe.each(["etp", "tr"] as const)("Minuta primeiro na tela — %s", (kind) => {
  const label = `Gerar ${kind.toUpperCase()} com base no processo`;
  const show = async (props: Record<string, unknown> = {}) => {
    const { default: Workspace } = await SCREENS[kind].load();
    await act(async () => { root.render(createElement(Workspace as React.ComponentType<{ processId: string }>, { processId: "p1", ...props })); });
    const buttons = el.byTag("button");
    return { compose: buttons.findIndex((b) => b.textContent === "Elaborar minuta pelo modelo"), generate: buttons.findIndex((b) => b.textContent === label), other: buttons.find((b) => (b.textContent ?? "").includes("Outras formas de começar")) };
  };
  it("com modelo vinculado: elaborar pelo modelo vem antes e a geração com IA fica recolhida", async () => {
    const s = await show();
    expect(s.compose).toBeGreaterThanOrEqual(0);
    expect(s.compose).toBeLessThan(s.generate);
    expect(s.other!.getAttribute("aria-expanded")).toBe("false");
  });
  it("quem entrou por importar encontra a importação aberta", async () => {
    expect((await show({ startWithImport: true })).other!.getAttribute("aria-expanded")).toBe("true");
  });
  it("sem modelo vinculado a entrada é a de sempre", async () => {
    h.data = {};
    const s = await show();
    expect(s.generate).toBeGreaterThanOrEqual(0);
    expect(s.other).toBeUndefined();
  });
});
