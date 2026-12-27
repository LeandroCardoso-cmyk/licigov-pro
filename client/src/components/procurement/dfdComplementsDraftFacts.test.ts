import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Só a apresentação do bloco: a captura governada tem testes próprios e exige o cliente da API.
vi.mock("./GovernedFieldsCapture", () => ({ default: () => null }));
vi.mock("./Disclosure", () => ({ default: (p: { title: string; children: React.ReactNode }) => React.createElement("section", null, p.title, p.children) }));

import DfdComplements from "./DfdComplements";

const field = { name: "etp.descricaoNecessidade", label: "Descrição da necessidade" };
const html = (draftFacts?: { variable: string; label: string; origin: string }[]) => renderToStaticMarkup(React.createElement(DfdComplements, {
  kind: "etp", processId: "p", blocked: false, onRecorded: () => undefined,
  governed: { blockingFields: [field] } as never,
  gaps: { missingValues: [], pendingDecisions: [], missingTableCells: [], ...(draftFacts ? { draftFacts } : {}) },
}));

describe("dados reaproveitados na minuta", () => {
  it("mostra o dado e a origem, e diz que falta registrar antes de emitir", () => {
    const out = html([{ variable: field.name, label: field.label, origin: "DFD emitido" }]);
    expect(out).toContain("Descrição da necessidade (DFD emitido)");
    expect(out).toContain("antes de emitir");
  });
  it("dado reaproveitado sem campo nesta tela continua contado, com o lugar onde se registra", () => {
    const out = renderToStaticMarkup(React.createElement(DfdComplements, {
      kind: "contrato", processId: "p", blocked: false, onRecorded: () => undefined, governed: null,
      gaps: { missingValues: [], pendingDecisions: [], missingTableCells: [], draftFacts: [{ variable: "contratacao.gestorContrato", label: "Gestor do contrato", origin: "Gestor registrado no contrato" }] },
    }));
    expect(out).toContain('data-total="1"');
    expect(out).toContain("na aba do TR: Gestor do contrato");
  });
  it("sem reaproveitamento, nada é anunciado", () => expect(html()).not.toContain("Já entrou na minuta"));
});
