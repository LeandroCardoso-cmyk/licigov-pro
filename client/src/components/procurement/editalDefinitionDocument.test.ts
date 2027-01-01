/** PORT-04 — documento do Anexo I (Termo de Referência ou Projeto Básico) na tela do Edital: uma escolha, um documento pedido, ausência explícita. */
import { beforeAll, describe, expect, it } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PreparationStateView } from "@/lib/editalPreparation";
import { buildEditalReadiness } from "@/lib/editalReadiness";
import { bridgeAllowsGeneration, definitionOf, pinForDefinition, trPinsPayload, withDefinitionLabel, type DefinitionDocumentView, type TemplateResolutionView } from "@/lib/editalTemplateBridge";
import EditalTemplateBridgeCard from "./EditalTemplateBridgeCard";

beforeAll(() => { (globalThis as unknown as { React: typeof React }).React = React; });

const bound = (definitionDocument?: DefinitionDocumentView): TemplateResolutionView => ({
  status: "BOUND", ...(definitionDocument ? { definitionDocument } : {}),
  template: { bindingId: "b", identityId: "i", displayName: "Concorrência", revisionId: "r", revision: 1, semanticHash: "a".repeat(64), scope: {} },
});
const PB: DefinitionDocumentView = { state: "CHOSEN", kind: "PROJETO_BASICO" };
const PENDING: DefinitionDocumentView = { state: "PENDING", kind: null };
const official = { documentId: "d", version: 2, contentHash: "h" };
const card = (definition?: DefinitionDocumentView, candidates: unknown[] = []) => renderToStaticMarkup(React.createElement(EditalTemplateBridgeCard, {
  resolution: bound(definition), candidates, selectedTrId: null, onSelectTr: () => undefined,
} as never));
const readiness = (definitionDocument?: DefinitionDocumentView) => buildEditalReadiness({
  status: "READY_FOR_PREPARATION", revisionId: "r1", catalogVersion: "cat/1", revisions: { process: 1, organization: 0, budget: 0 }, budgetDisclosure: "publico",
  participation: { default: "Ampla" }, participationPending: false, trPin: { state: "REQUIRED" }, sections: [], facts: {}, canonicalFields: [], orgProfile: null,
  ...(definitionDocument ? { definitionDocument } : {}), summary: { groups: [], reusedAutomatically: 0, pendingDecisions: 0 },
  metrics: { TOTAL_TEMPLATE_FIELDS: 0, AUTO_RESOLVED: 0, ORG_REUSED: 0, TR_PROJECTED: 0, DECIDED: 0, CONDITIONAL_HIDDEN: 0, POST_AWARD_HIDDEN: 0, OPTIONAL_HIDDEN: 0, MANUAL_DECISIONS_VISIBLE: 0, LEGACY_SHADOWED: 0 },
} as unknown as PreparationStateView, {});

describe("PORT-04 — documento do Anexo I na tela", () => {
  it("o pino vai ao servidor no tipo do documento escolhido; o pino do TR não muda", () => {
    expect(trPinsPayload(pinForDefinition(official, "PROJETO_BASICO"))).toEqual({ officialPins: { PROJETO_BASICO: official } });
    expect(trPinsPayload(pinForDefinition({ documentId: "d", revision: 1, contentHash: "h" }, "PROJETO_BASICO"))).toEqual({ preliminaryPins: { PROJETO_BASICO: { documentId: "d", revision: 1, contentHash: "h" } } });
    expect(pinForDefinition(official, "TR")).toBe(official);
    expect(trPinsPayload(official)).toEqual({ officialPins: { TR: official } });
  });
  it("sem documento: o modelo condicional permite a minuta com lacuna; o modelo que só cita o TR continua exigindo o TR", () => {
    expect(definitionOf(bound())).toEqual({ state: "FIXED", kind: "TR" });
    expect(bridgeAllowsGeneration(bound(), null).allowed).toBe(false);
    expect(bridgeAllowsGeneration(bound(PB), null).allowed).toBe(true);
    expect(bridgeAllowsGeneration(bound(PENDING), null).allowed).toBe(true);
    const choose = bridgeAllowsGeneration(bound(PB), null, true);
    expect(choose.allowed).toBe(false);
    expect(choose.reason).toContain("Projeto Básico");
    expect(choose.reason).not.toMatch(/\bTR\b/);
  });
  it("cartão: decisão pendente não pede documento; Projeto Básico ausente é dito; os textos citam um só documento", () => {
    expect(card(PENDING)).toContain("edital-definition-pending");
    const absent = card(PB);
    expect(absent).toContain("edital-definition-absent");
    expect(absent).toContain("Ainda não há Projeto Básico neste processo");
    expect(absent).not.toMatch(/\bTR\b/);
    const withDoc = card(PB, [{ documentId: "d", title: "Projeto", version: 1, contentHash: "h".repeat(64), status: "emitido", createdAt: "2026-11-01T00:00:00Z", current: true }]);
    expect(withDoc).toContain("Projeto Básico oficial");
    expect(card()).toContain("TR_OFICIAL_EXATO_NECESSARIO");
  });
  it("prontidão: a falta do documento barra a emissão, não a minuta; antes da decisão, nenhum documento é contado como pendência", () => {
    const step = (d?: DefinitionDocumentView) => readiness(d).steps.find((s) => s.key === "TR_OFFICIAL")!;
    expect(step()).toMatchObject({ blocks: "ELABORACAO", count: 1 });
    expect(step(PB)).toMatchObject({ blocks: "EMISSAO", count: 1 });
    expect(step(PB).title).toContain("Projeto Básico");
    expect(step(PENDING)).toMatchObject({ blocks: "EMISSAO", count: 0, title: "Documento do Anexo I" });
    expect(readiness(PENDING).tr.awaitingDecision).toBe(true);
    expect(readiness(PENDING).nextStep).not.toBe("TR_OFFICIAL");
  });
  it("rótulo: só troca quando o documento é o Projeto Básico", () => {
    expect(withDefinitionLabel("TR oficial e Termo de Referência", "PROJETO_BASICO")).toBe("Projeto Básico oficial e Projeto Básico");
    expect(withDefinitionLabel("TR oficial", "TR")).toBe("TR oficial");
    expect(withDefinitionLabel("CONTRATO", "PROJETO_BASICO")).toBe("CONTRATO");
  });
});
