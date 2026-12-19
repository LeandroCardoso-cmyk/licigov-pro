/**
 * MODEL-ONBOARDING-FAST-01 (MO-01 / MO-11) — renderização REAL (react-dom/server, sem DOM) do onboarding de modelos com tRPC mockado:
 *  - primeiro acesso: aviso com as 4 ações; renderizar NÃO chama nenhuma mutação (nada é escrito ao montar/logar);
 *  - "Agora não" = só preferência local por usuário + órgão;
 *  - diálogo: resumo da prévia com efeitos por item e bloqueios, botão com o texto EXATO da ação; abrir o diálogo não adota nada.
 * Limite: sem navegador real (clique/fluxo visual não é demonstrado aqui) — E2E visual permanece NOT_VERIFIED.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

const st = vi.hoisted(() => ({
  preview: { data: undefined as unknown, isLoading: false, error: null as unknown, refetch: () => Promise.resolve() },
  mutateCalls: 0,
  previewInputs: [] as unknown[],
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ institutionalTemplates: { derivation: { adoptionPlan: { invalidate: () => {} } }, catalog: { list: { invalidate: () => {} } } } }),
    institutionalTemplates: {
      derivation: {
        adoptionPreview: { useQuery: (input: unknown) => { st.previewInputs.push(input); return st.preview; } },
        adoptCoordinated: { useMutation: () => ({ mutateAsync: async () => { st.mutateCalls++; return { items: [] }; }, isPending: false }) },
      },
    },
  },
}));
vi.mock("@/components/ui/dialog", () => {
  const pass = ({ children }: { children?: unknown }) => createElement("div", null, children as never);
  return { Dialog: pass, DialogContent: pass, DialogDescription: pass, DialogFooter: pass, DialogHeader: pass, DialogTitle: pass };
});

(globalThis as { React?: typeof React }).React = React;
import { ModelOnboardingPrompt } from "./ModelOnboardingPrompt";
import { CoordinatedAdoptionDialog } from "./CoordinatedAdoptionDialog";
import {
  allowedEffects, confirmLabel, coordinatedOutcomeLabel, deferKey, deferOnboarding, isOnboardingDeferred, normalizeEffects, recommendedForOnboarding, shouldOfferOnboarding,
} from "@/lib/modelOnboarding";
import type { AdoptionPlanItemView } from "@/lib/adoptionPlanView";

const item = (over: Partial<AdoptionPlanItemView> = {}): AdoptionPlanItemView => ({
  package: { modelKey: "EDITAL_PREGAO_ELETRONICO_BLL", displayName: "Edital — Pregão Eletrônico (BLL)", documentKind: "edital", version: "1.0.1-draft", declaredScope: {}, legalReviewStatus: "PENDING" },
  state: "NOT_ADOPTED", action: "DERIVE", adopted: [], notes: [], ...over,
});
const memStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };
const FLOORS = { register: "operator", available: "manager", bind: "manager" };

beforeEach(() => { st.mutateCalls = 0; st.previewInputs = []; st.preview = { data: undefined, isLoading: false, error: null, refetch: () => Promise.resolve() }; });

describe("MO-01 — primeiro acesso sem escrita", () => {
  it("aviso aparece só para quem pode preparar, módulo ligado, órgão sem modelos e com modelo não adotado", () => {
    const base = { enabled: true, canRegister: true, catalogCount: 0, planItems: [item()], deferred: false };
    expect(shouldOfferOnboarding(base)).toBe(true);
    expect(shouldOfferOnboarding({ ...base, canRegister: false })).toBe(false);
    expect(shouldOfferOnboarding({ ...base, enabled: false })).toBe(false);
    expect(shouldOfferOnboarding({ ...base, catalogCount: 1 })).toBe(false);
    expect(shouldOfferOnboarding({ ...base, catalogCount: null })).toBe(false);
    expect(shouldOfferOnboarding({ ...base, deferred: true })).toBe(false);
    expect(shouldOfferOnboarding({ ...base, planItems: [item({ state: "ADOPTED_CURRENT", action: "NONE" })] })).toBe(false);
  });

  it("renderiza as 4 ações e nenhuma mutação é chamada ao montar", () => {
    const html = renderToStaticMarkup(createElement(ModelOnboardingPrompt, { recommendedNames: ["Edital BLL"], onUseRecommended: () => {}, onChoose: () => {}, onOwnModel: () => {}, onDefer: () => {} }));
    for (const t of ["Usar modelos recomendados", "Escolher modelos", "Usar meu modelo", "Agora não", "Nada é criado antes de você ver o resumo e confirmar"]) expect(html).toContain(t);
    expect(st.mutateCalls).toBe(0);
  });

  it("'Agora não' grava só preferência LOCAL por usuário + órgão (isolada entre usuários e órgãos)", () => {
    const s = memStore();
    expect(isOnboardingDeferred(s, 7, 3)).toBe(false);
    deferOnboarding(s, 7, 3);
    expect(isOnboardingDeferred(s, 7, 3)).toBe(true);
    expect(isOnboardingDeferred(s, 8, 3)).toBe(false);
    expect(isOnboardingDeferred(s, 7, 4)).toBe(false);
    expect([...s.m.keys()]).toEqual([deferKey(7, 3)]);
    expect(isOnboardingDeferred(null, 7, 3)).toBe(false);
    expect(isOnboardingDeferred({ getItem: () => { throw new Error("bloqueado"); } }, 7, 3)).toBe(false);
  });

  it("página: nenhuma mutação de adoção é disparada em efeito de montagem (só por clique)", () => {
    const page = readFileSync(path.resolve(__dirname, "../../pages/InstitutionalTemplates.tsx"), "utf8");
    // a página não usa useEffect algum (nenhum efeito de montagem pode disparar escrita); mutações só existem dentro de handlers de clique
    expect(page).not.toMatch(/useEffect/);
    const dialog = readFileSync(path.resolve(__dirname, "./CoordinatedAdoptionDialog.tsx"), "utf8");
    expect(dialog).not.toMatch(/useEffect/);
  });
});

describe("MO-11 — resumo e confirmação única", () => {
  it("efeitos por papel: operator só prepara; manager prepara, disponibiliza e usa; vincular exige disponibilizar", () => {
    expect(allowedEffects("operator", FLOORS)).toEqual({ makeAvailable: false, bind: false });
    expect(allowedEffects("manager", FLOORS)).toEqual({ makeAvailable: true, bind: true });
    expect(normalizeEffects({ makeAvailable: false, bind: true }, { makeAvailable: true, bind: true })).toEqual({ makeAvailable: false, bind: false });
    const it = (pe: string[], bl: string[] = []) => ({ plannedEffects: pe, blockers: bl.map((code) => ({ code })) });
    // rótulo derivado da PRÉVIA (o que será feito), não do pedido
    expect(confirmLabel([it(["PREPARE", "MAKE_AVAILABLE", "BIND"]), it(["PREPARE", "MAKE_AVAILABLE", "BIND"])])).toBe("Preparar, disponibilizar e usar 2 modelo(s)");
    expect(confirmLabel([it(["PREPARE", "MAKE_AVAILABLE"], ["BINDING_CONFLICT"])])).toBe("Preparar e disponibilizar 1 modelo(s)");
    expect(confirmLabel([it(["PREPARE"])])).toBe("Preparar 1 modelo(s) como rascunho");
    expect(confirmLabel([it(["MAKE_AVAILABLE"])])).toBe("Disponibilizar 1 modelo(s)");
    expect(confirmLabel([it(["PREPARE", "MAKE_AVAILABLE"], ["LEGAL_EVIDENCE_REQUIRED"])])).toBe("Preparar e aprovar 1 modelo(s)");
    expect(confirmLabel([it([]), it(["PREPARE", "MAKE_AVAILABLE", "BIND"])])).toBe("Preparar, disponibilizar e usar 1 modelo(s)");
    expect(confirmLabel([it([])])).toBe("Nada a fazer");
  });

  it("recomendados: não adotados, priorizando RECOMMENDED", () => {
    const a = item({ package: { ...item().package, modelKey: "A" }, recommendation: { level: "RECOMMENDED", evidence: "" } });
    const b = item({ package: { ...item().package, modelKey: "B" } });
    expect(recommendedForOnboarding([a, b])).toEqual(["A"]);
    expect(recommendedForOnboarding([b])).toEqual(["B"]);
    expect(recommendedForOnboarding([item({ state: "ADOPTED_CURRENT", action: "NONE" })])).toEqual([]);
  });

  it("diálogo mostra efeitos planejados e bloqueios; botão com a ação exata; abrir não adota", () => {
    st.preview.data = { digest: "d".repeat(64), items: [
      { modelKey: "EDITAL_PREGAO_ELETRONICO_BLL", displayName: "Edital BLL", version: "1.0.1-draft", state: "NOT_PREPARED", plannedEffects: ["PREPARE", "MAKE_AVAILABLE", "BIND"], blockers: [] },
      { modelKey: "X", displayName: "Contrato", version: "1", state: "PUBLISHED_UNBOUND", plannedEffects: [], blockers: [{ code: "BINDING_CONFLICT", message: "o órgão já usa outro modelo neste escopo; ele será mantido" }] },
    ] };
    const html = renderToStaticMarkup(createElement(CoordinatedAdoptionDialog, { modelKeys: ["EDITAL_PREGAO_ELETRONICO_BLL", "X"], allowed: { makeAvailable: true, bind: true }, onClose: () => {} }));
    expect(html).toContain("Resumo antes de confirmar");
    expect(html).toContain("criar o rascunho do órgão; aprovar e disponibilizar (dois registros distintos); usar automaticamente nos processos deste tipo");
    expect(html).toContain("ele será mantido");
    expect(html).toContain("Nada a fazer.");
    expect(html).toContain("Preparar, disponibilizar e usar 1 modelo(s)");   // só o item acionável conta
    expect(html).toContain("Nenhum modelo existente é substituído");
    expect(st.previewInputs[0]).toEqual({ modelKeys: ["EDITAL_PREGAO_ELETRONICO_BLL", "X"], effects: { makeAvailable: true, bind: true } });
    expect(st.mutateCalls).toBe(0);
  });

  it("operator: diálogo só oferece rascunho (disponibilizar desabilitado com motivo)", () => {
    st.preview.data = { digest: "d".repeat(64), items: [{ modelKey: "K", displayName: "Edital BLL", version: "1", state: "NOT_PREPARED", plannedEffects: ["PREPARE"], blockers: [] }] };
    const html = renderToStaticMarkup(createElement(CoordinatedAdoptionDialog, { modelKeys: ["K"], allowed: { makeAvailable: false, bind: false }, onClose: () => {} }));
    expect(html).toContain("Preparar 1 modelo(s) como rascunho");
    expect(html).toContain("a disponibilização fica com a gestão");
    expect(st.previewInputs[0]).toEqual({ modelKeys: ["K"], effects: { makeAvailable: false, bind: false } });
  });

  it("rótulos de resultado por item", () => {
    expect(coordinatedOutcomeLabel({ modelKey: "k", outcome: "READY_BOUND" })).toBe("Pronto para uso");
    expect(coordinatedOutcomeLabel({ modelKey: "k", outcome: "AVAILABLE_UNBOUND", code: "BINDING_CONFLICT" })).toMatch(/mantido/);
    expect(coordinatedOutcomeLabel({ modelKey: "k", outcome: "FAILED_RETRYABLE", message: "x" })).toMatch(/tentar de novo/);
  });
});
