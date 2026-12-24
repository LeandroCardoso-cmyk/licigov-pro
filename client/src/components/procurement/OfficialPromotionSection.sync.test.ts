/**
 * HOTFIX da prévia documental — a tela não pode oferecer nem confirmar emissão com prévia ou resumo atrasado (DFD, ETP e TR). Monta o painel real
 * com as consultas simuladas e percorre a recomposição passo a passo; o backend segue revalidando o hash e os bloqueios na emissão.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { click, installMiniDom, type MiniElement } from "@/test/miniDom";
(globalThis as { React?: typeof React }).React = React;

type Summary = { hash: string | null; blockers: string[]; isFetching: boolean };
const h = vi.hoisted(() => ({
  summary: { hash: "h1", blockers: [], isFetching: false } as { hash: string | null; blockers: string[]; isFetching: boolean },
  promote: vi.fn(), invalidated: [] as string[],
}));

vi.mock("@/lib/trpc", () => {
  const inv = (name: string) => ({ invalidate: async () => { h.invalidated.push(name); } });
  return {
    trpc: {
      useUtils: () => ({
        procurementProcess: { loadDFD: inv("loadDFD"), reviewableDraft: inv("reviewableDraft"), officialSummary: inv("officialSummary") },
        documentEngine: { list: inv("list") }, directProcurement: { getPreparatoryDocuments: inv("prep") },
      }),
      procurementProcess: {
        officialSummary: {
          useQuery: () => ({
            isSuccess: true, isFetching: h.summary.isFetching,
            data: {
              draft: { exists: true, status: "rascunho", contentHash: h.summary.hash }, latestOfficial: null, diverged: false, neverEmitted: true,
              blockers: h.summary.blockers.map((m) => ({ code: m, message: m })), diffFromLatest: null,
            },
          }),
        },
        promoteOfficial: { useMutation: () => ({ mutate: h.promote, isPending: false, isError: false, isSuccess: false, error: null }) },
      },
    },
  };
});
vi.mock("@/_core/hooks/useProcessPermissions", () => ({ useProcessPermissions: () => ({ canEmit: true, canAuthor: true, loading: false }) }));
vi.mock("@/components/documents/OfficialDocumentPanel", () => ({ default: () => null }));
vi.mock("@/components/procurement/ProcessLegalOpinionPanel", () => ({ default: () => null }));

let dom: ReturnType<typeof installMiniDom>;
let createRoot: typeof import("react-dom/client").createRoot;
let Section: typeof import("./OfficialPromotionSection").default;
let root: Root;
let el: MiniElement;
let client: QueryClient;

beforeAll(async () => {
  dom = installMiniDom();
  ({ createRoot } = await import("react-dom/client"));
  ({ default: Section } = await import("./OfficialPromotionSection"));
});
beforeEach(() => {
  h.summary = { hash: "h1", blockers: [], isFetching: false };
  h.promote.mockClear();
  h.invalidated.length = 0;
  client = new QueryClient();
  el = dom.createContainer();
  root = createRoot(el as unknown as HTMLElement);
});
afterEach(() => act(() => root.unmount()));
afterAll(() => dom.restore());

type Kind = "dfd" | "etp" | "tr";
const texto = (q: number) => `## Quantidade\n\nQuantidade estimada: ${q} unidades.`;
function show(kind: Kind, hash: string, q: number, summary: Partial<Summary> = {}, hasUnsavedEdits = false): void {
  Object.assign(h.summary, summary);
  const reviewSnapshot = { id: "d1", kind, title: "Documento", content: texto(q), status: "rascunho", contentHash: hash, updatedAt: "2026-12-24T12:00:00Z" };
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Section, { processId: "p1", kind, reviewSnapshot, hasUnsavedEdits }))));
}
const button = (label: string) => el.byTag("button").find((b) => b.textContent === label);
const enabled = (label: string) => { const b = button(label); return !!b && !b.hasAttribute("disabled"); };
/** O TanStack Query avisa os observadores no próximo ciclo. */
const tick = () => new Promise((r) => setTimeout(r, 0));
const EMIT = "Emitir documento oficial";

describe.each<Kind>(["dfd", "etp", "tr"])("Painel de emissão durante a recomposição — %s", (kind) => {
  it("percurso completo: gravação, releitura e resumo novo; só libera quando prévia e resumo combinam", async () => {
    show(kind, "h1", 250);
    expect(enabled(EMIT)).toBe(true);

    // 1. recomposição em curso: nada foi invalidado ainda, mas o conteúdo está para mudar.
    let finish!: () => void;
    const write = client.getMutationCache().build(client, {
      mutationKey: [["institutionalTemplates", "compose", "generate"]], mutationFn: () => new Promise<void>((r) => { finish = r; }),
    });
    let done!: Promise<unknown>;
    await act(async () => { done = write.execute(undefined); await tick(); });
    expect(enabled(EMIT)).toBe(false);
    expect(el.byTestId("emission-updating-notice")).not.toBeNull();
    await act(async () => { finish(); await done; await tick(); });

    // 2. a prévia nova chega antes do resumo, sem sinal de releitura: bloqueia e pede a releitura uma única vez.
    show(kind, "h2", 300);
    expect(el.byTestId("document-markdown-view")!.textContent).toContain("300 unidades");
    expect(el.byTestId("document-markdown-view")!.textContent).not.toContain("250");
    expect(enabled(EMIT)).toBe(false);
    show(kind, "h2", 300);
    const reread = [kind === "dfd" ? "loadDFD" : "reviewableDraft", "officialSummary"];
    expect(h.invalidated).toEqual(reread);
    // se a releitura automática não resolver, a pessoa pode pedir outra (sem laço e sem ficar presa).
    act(() => click(button("Atualizar")!));
    expect(h.invalidated).toEqual([...reread, ...reread]);

    // 3. resumo relendo; depois chega com pendência; depois limpo.
    show(kind, "h2", 300, { isFetching: true });
    expect(enabled(EMIT)).toBe(false);
    show(kind, "h2", 300, { isFetching: false, hash: "h2", blockers: ["9 marcadores pendentes"] });
    expect(enabled(EMIT)).toBe(false);
    expect(el.textContent).toContain("9 marcadores pendentes");
    show(kind, "h2", 300, { blockers: [] });
    expect(enabled(EMIT)).toBe(true);
    expect(el.byTestId("emission-updating-notice")).toBeNull();
  });

  it("confirmação já aberta também fica indisponível; volta a valer só com tudo atual", () => {
    show(kind, "h1", 250);
    act(() => click(button(EMIT)!));
    expect(enabled("Confirmar")).toBe(true);
    for (const bad of [{ isFetching: true }, { hash: "h2" }, { blockers: ["pendência nova"] }]) {
      show(kind, "h1", 250, bad);
      expect(enabled("Confirmar")).toBe(false);
      act(() => click(button("Confirmar")!));
      show(kind, "h1", 250, { hash: "h1", blockers: [], isFetching: false });
    }
    show(kind, "h1", 250, {}, true);
    expect(enabled("Confirmar")).toBe(false);
    expect(h.promote).not.toHaveBeenCalled();

    show(kind, "h1", 250);
    act(() => click(button("Confirmar")!));
    expect(h.promote).toHaveBeenCalledTimes(1);
    expect(h.promote.mock.calls[0]![0]).toMatchObject({ kind, expectedContentHash: "h1" });
  });

  it("conteúdo novo com a confirmação aberta cancela a confirmação (controle existente)", () => {
    show(kind, "h1", 250);
    act(() => click(button(EMIT)!));
    show(kind, "h2", 300, { hash: "h2" });
    expect(button("Confirmar")).toBeUndefined();
    expect(el.textContent).toContain("Revise novamente antes de emitir");
  });
});
