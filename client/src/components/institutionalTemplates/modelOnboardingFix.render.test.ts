/**
 * MODEL-ONBOARDING-FAST-01-FIX (P1-MO-01) — seleção residual e prévia desatualizada após adoção coordenada.
 *  - seleção efetiva = interseção com os itens ainda elegíveis do plano ATUAL (escolhas manuais válidas preservadas);
 *  - resumo em carregamento/atualização/erro NÃO é confirmável — nem pelo botão nem pelo handler (clique capturado e chamado direto);
 *  - após sucesso a prévia também é invalidada (além de plano e catálogo) e o resultado por modelo continua visível;
 *  - expectedDigest e idempotencyKey continuam indo no envio.
 * Renderização real (react-dom/server) com tRPC mockado; sem navegador — E2E visual permanece NOT_VERIFIED.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const st = vi.hoisted(() => ({
  preview: { data: undefined as unknown, isLoading: false, isFetching: false, error: null as unknown, refetch: () => Promise.resolve() },
  plan: { data: [] as unknown[], isLoading: false },
  mutateInputs: [] as unknown[],
  batchInputs: [] as unknown[],
  invalidated: [] as string[],
  buttons: [] as { text: string; disabled: boolean; onClick?: () => void }[],
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      institutionalTemplates: {
        derivation: {
          adoptionPlan: { invalidate: async () => { st.invalidated.push("adoptionPlan"); } },
          adoptionPreview: { invalidate: async () => { st.invalidated.push("adoptionPreview"); } },
        },
        catalog: { list: { invalidate: async () => { st.invalidated.push("catalog.list"); } } },
      },
    }),
    procurementProcess: { licitacoesProfile: { useQuery: () => ({ data: undefined }) } },
    institutionalTemplates: {
      derivation: {
        adoptionPlan: { useQuery: () => st.plan },
        deriveBatch: { useMutation: () => ({ mutateAsync: async (i: unknown) => { st.batchInputs.push(i); return []; }, isPending: false }) },
        updatePreview: { useQuery: () => ({ data: undefined, isLoading: false, error: null }) },
        prepareUpdate: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) },
        adoptionPreview: { useQuery: () => st.preview },
        adoptCoordinated: { useMutation: () => ({ mutateAsync: async (i: unknown) => { st.mutateInputs.push(i); return { items: [{ modelKey: "K", outcome: "READY_BOUND" }] }; }, isPending: false }) },
      },
    },
  },
}));
vi.mock("@/components/ui/dialog", () => {
  const pass = ({ children }: { children?: unknown }) => createElement("div", null, children as never);
  return { Dialog: pass, DialogContent: pass, DialogDescription: pass, DialogFooter: pass, DialogHeader: pass, DialogTitle: pass };
});
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, disabled, onClick }: { children?: unknown; disabled?: boolean; onClick?: () => void }) => {
    const text = (Array.isArray(children) ? children.join("") : String(children ?? ""));
    st.buttons.push({ text, disabled: !!disabled, onClick });
    return createElement("button", { disabled }, children as never);
  },
}));
vi.mock("wouter", () => ({ Link: ({ children }: { children?: unknown }) => createElement("a", null, children as never) }));

(globalThis as { React?: typeof React }).React = React;
import { CoordinatedAdoptionDialog } from "./CoordinatedAdoptionDialog";
import { AdoptionPlanPanel } from "./AdoptionPlanPanel";
import { effectiveSelection, type AdoptionPlanItemView } from "@/lib/adoptionPlanView";
import { previewConfirmable } from "@/lib/modelOnboarding";

const item = (key: string, over: Partial<AdoptionPlanItemView> = {}): AdoptionPlanItemView => ({
  package: { modelKey: key, displayName: `Modelo ${key}`, documentKind: "contrato", version: "1.0.1-draft", declaredScope: {}, legalReviewStatus: "PENDING" },
  state: "NOT_ADOPTED", action: "DERIVE", adopted: [], notes: [], ...over,
});
const adopted = (key: string) => item(key, { state: "ADOPTED_CURRENT", action: "NONE", adopted: [{ identityId: "ti1", slug: "s" } as never] });
const OLD_PV = { digest: "a".repeat(64), items: [{ modelKey: "K", displayName: "Edital BLL", version: "1.0.1-draft", state: "NOT_PREPARED", plannedEffects: ["PREPARE", "MAKE_AVAILABLE", "BIND"], blockers: [] }] };
const NEW_PV = { digest: "b".repeat(64), items: [{ modelKey: "K", displayName: "Edital BLL", version: "1.0.1-draft", state: "IN_USE", plannedEffects: [], blockers: [] }] };
const confirmBtn = () => st.buttons.find((b) => b.text !== "Cancelar" && b.text !== "Fechar");
const renderDialog = () => renderToStaticMarkup(createElement(CoordinatedAdoptionDialog, { modelKeys: ["K"], allowed: { makeAvailable: true, bind: true }, onClose: () => {} }));

beforeEach(() => {
  st.mutateInputs = []; st.batchInputs = []; st.invalidated = []; st.buttons = [];
  st.preview = { data: undefined, isLoading: false, isFetching: false, error: null, refetch: () => Promise.resolve() };
  st.plan = { data: [], isLoading: false };
});

describe("P1-MO-01 — seleção efetiva reconciliada com o plano atual", () => {
  it("remove chave que deixou de ser elegível (adotada) e preserva as demais escolhas válidas, na ordem", () => {
    expect(effectiveSelection(["A", "B", "C"], [adopted("A"), item("B"), item("C", { action: "DERIVE_UPDATE_DRAFT", state: "UPDATE_AVAILABLE" } as never)])).toEqual(["B", "C"]);
    expect(effectiveSelection(["A"], [adopted("A")])).toEqual([]);
    expect(effectiveSelection(["Z", "B"], [item("B")])).toEqual(["B"]);       // chave inexistente no plano não conta
    expect(effectiveSelection(["B", "B"], [item("B")])).toEqual(["B"]);       // sem duplicidade na contagem
    expect(effectiveSelection(["B"], [item("B", { action: "REVIEW_UPDATE" } as never)])).toEqual([]); // revisão manual não entra no lote
    expect(effectiveSelection([], [item("B")])).toEqual([]);                  // seleção manual vazia é respeitada (não re-sugere)
  });

  it("painel com o único modelo já adotado: ações com 0 modelo(s) e desabilitadas; handlers não disparam nada", () => {
    st.plan = { data: [adopted("K")], isLoading: false };
    const opened: string[][] = [];
    const html = renderToStaticMarkup(createElement(AdoptionPlanPanel, { onUseSelected: (k: string[]) => opened.push(k) }));
    expect(html).toContain("Usar 0 modelo(s) selecionado(s)");
    expect(html).toContain("Preparar 0 modelo(s) como rascunho");
    expect(html).not.toContain('type="checkbox"');
    const use = st.buttons.find((b) => b.text.startsWith("Usar "));
    const prep = st.buttons.find((b) => b.text.startsWith("Preparar "));
    expect(use?.disabled).toBe(true);
    expect(prep?.disabled).toBe(true);
    use?.onClick?.(); prep?.onClick?.();
    expect(opened).toEqual([]);
    expect(st.batchInputs).toEqual([]);
  });
});

describe("P1-MO-01 — resumo obsoleto/em atualização/erro não é confirmável", () => {
  it("regra pura: só resumo corrente, sem fetch, sem erro, sem envio pendente, sem resultado e com efeito planejado", () => {
    const base = { hasPreview: true, isFetching: false, hasError: false, isPending: false, done: false, items: OLD_PV.items };
    expect(previewConfirmable(base)).toBe(true);
    expect(previewConfirmable({ ...base, hasPreview: false })).toBe(false);
    expect(previewConfirmable({ ...base, isFetching: true })).toBe(false);
    expect(previewConfirmable({ ...base, hasError: true })).toBe(false);
    expect(previewConfirmable({ ...base, isPending: true })).toBe(false);
    expect(previewConfirmable({ ...base, done: true })).toBe(false);
    expect(previewConfirmable({ ...base, items: NEW_PV.items })).toBe(false);
  });

  it("reabertura com cache anterior durante refetch: não mostra os efeitos antigos, botão desabilitado e o handler recusa", async () => {
    st.preview = { ...st.preview, data: OLD_PV, isFetching: true };
    const html = renderDialog();
    expect(html).toContain("Atualizando o resumo…");
    expect(html).not.toContain("criar o rascunho do órgão");
    const btn = confirmBtn();
    expect(btn?.disabled).toBe(true);
    expect(btn?.text).toBe("Atualizando o resumo…");   // rótulo não repete a ação do resumo obsoleto
    await (btn?.onClick as (() => Promise<void>) | undefined)?.();
    expect(st.mutateInputs).toEqual([]);
  });

  it("prévia com erro (mesmo com dado antigo em cache): desabilitado e handler recusa", async () => {
    st.preview = { ...st.preview, data: OLD_PV, error: { message: "falha ao montar o resumo" } };
    const html = renderDialog();
    expect(html).toContain("falha ao montar o resumo");
    const btn = confirmBtn();
    expect(btn?.disabled).toBe(true);
    await (btn?.onClick as (() => Promise<void>) | undefined)?.();
    expect(st.mutateInputs).toEqual([]);
  });

  it("carregando sem dado: desabilitado", () => {
    st.preview = { ...st.preview, isLoading: true, isFetching: true };
    expect(renderDialog()).toContain("Montando o resumo…");
    expect(confirmBtn()?.disabled).toBe(true);
  });

  it("resumo corrente pós-adoção ('Em uso'): Nada a fazer, desabilitado", () => {
    st.preview = { ...st.preview, data: NEW_PV };
    const html = renderDialog();
    expect(html).toContain("Nada a fazer.");
    expect(confirmBtn()?.text).toBe("Nada a fazer");
    expect(confirmBtn()?.disabled).toBe(true);
  });

  it("resumo corrente acionável: confirma UMA vez com expectedDigest + idempotencyKey e invalida plano, PRÉVIA e catálogo", async () => {
    st.preview = { ...st.preview, data: OLD_PV };
    renderDialog();
    const btn = confirmBtn();
    expect(btn?.disabled).toBe(false);
    expect(btn?.text).toBe("Preparar, disponibilizar e usar 1 modelo(s)");
    await (btn?.onClick as (() => Promise<void>) | undefined)?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(st.mutateInputs).toHaveLength(1);
    const sent = st.mutateInputs[0] as { modelKeys: string[]; expectedDigest: string; confirm: boolean; idempotencyKey: string; effects: unknown };
    expect(sent.modelKeys).toEqual(["K"]);
    expect(sent.expectedDigest).toBe(OLD_PV.digest);
    expect(sent.confirm).toBe(true);
    expect(typeof sent.idempotencyKey).toBe("string");
    expect(sent.effects).toEqual({ makeAvailable: true, bind: true });
    expect(st.invalidated.sort()).toEqual(["adoptionPlan", "adoptionPreview", "catalog.list"]);
  });

  it("variantes preservadas: só rascunho (operator) e disponibilizar sem uso automático continuam confirmáveis", () => {
    st.preview = { ...st.preview, data: { digest: "c".repeat(64), items: [{ ...OLD_PV.items[0], plannedEffects: ["PREPARE"] }] } };
    renderToStaticMarkup(createElement(CoordinatedAdoptionDialog, { modelKeys: ["K"], allowed: { makeAvailable: false, bind: false }, onClose: () => {} }));
    expect(confirmBtn()?.text).toBe("Preparar 1 modelo(s) como rascunho");
    expect(confirmBtn()?.disabled).toBe(false);
    st.buttons = [];
    st.preview = { ...st.preview, data: { digest: "c".repeat(64), items: [{ ...OLD_PV.items[0], plannedEffects: ["PREPARE", "MAKE_AVAILABLE"] }] } };
    renderDialog();
    expect(confirmBtn()?.text).toBe("Preparar e disponibilizar 1 modelo(s)");
    expect(confirmBtn()?.disabled).toBe(false);
  });
});
