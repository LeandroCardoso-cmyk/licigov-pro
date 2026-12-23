/**
 * ADOPTION-FAST-01 — painel de trechos do termo composto: alvo exato (o servidor localiza rascunho/processo), rótulo do documento e
 * regras de apresentação (somente pessoa autorizada registra; nenhum preenchimento automático).
 */
import { describe, it, expect, vi } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../../lib/trpc", () => ({ trpc: { institutionalTemplates: { reviews: { resolveSlot: { useMutation: () => ({ mutateAsync: vi.fn() }) } } } } }));
(globalThis as { React?: typeof React }).React = React;
import ComposedTermSlots, { slotTarget, SLOT_DOC_LABEL } from "./ComposedTermSlots";

const slot = { slotKey: "obrigacoes-especificas-contratado", label: "Obrigações específicas do contratado", state: "PENDING", revision: 0, inline: false, declaredNoneAllowed: true, declaredNoneText: "Não há obrigações adicionais.", currentText: null, context: { before: "O contratado obriga-se a:", after: "" } } as never;
const render = (canWrite: boolean, instrument: "contrato" | "apostilamento" = "contrato") => renderToStaticMarkup(createElement(ComposedTermSlots, {
  instrument, contractId: "c1", instrumentId: "a1", contentHash: "ab".repeat(32), manifestId: "m1", slots: [slot], canWrite, onResolved: () => {} }));

describe("ComposedTermSlots", () => {
  it("alvo: contrato/extinção só com o contrato; aditivo/apostilamento com o instrumento — nunca rascunho nem processo", () => {
    expect(slotTarget("contrato", "c1")).toEqual({ kind: "contrato", contractId: "c1" });
    expect(slotTarget("rescisao", "c1")).toEqual({ kind: "rescisao", contractId: "c1" });
    expect(slotTarget("apostilamento", "c1", "a1")).toEqual({ kind: "apostilamento", contractId: "c1", instrumentId: "a1" });
    expect(slotTarget("aditivo", "c1", "d1")).toEqual({ kind: "aditivo", contractId: "c1", instrumentId: "d1" });
    expect(Object.keys(SLOT_DOC_LABEL).sort()).toEqual(["aditivo", "apostilamento", "contrato", "rescisao"]);
  });
  it("pessoa autorizada vê as ações de redação; sem permissão os botões ficam desabilitados e o aviso aparece", () => {
    const ok = render(true);
    expect(ok).toContain("Registrar redação deste trecho");
    expect(ok).toContain("Não há conteúdo adicional");
    expect(ok).not.toContain("O registro da redação é feito por pessoa autorizada");
    const denied = render(false);
    expect(denied).toContain("O registro da redação é feito por pessoa autorizada");
    expect(denied).toMatch(/disabled=""[^>]*>Registrar redação deste trecho/);
  });
  it("o documento do entorno é o do instrumento (não 'Edital')", () => {
    expect(render(true, "apostilamento")).toContain("No apostilamento: ");
    expect(render(true)).not.toContain("No Edital: ");
  });
});
