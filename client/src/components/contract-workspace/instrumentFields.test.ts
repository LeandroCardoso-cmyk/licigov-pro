/**
 * CONTRACTUAL-READINESS-01 (complemento) — registro dos dados do termo no Contract Workspace: lógica pura (condicionais ao vivo, pendências,
 * seção completa) e renderização (rótulos operacionais, contexto somente leitura, aviso de dados legados, papéis).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasChanges, liveFacts, missingNow, plainMessage, sectionPayload, suggestionFormValue, usableSuggestions, visibility, type InstrumentField, type InstrumentSection } from "./instrumentFields";

const f = (o: Partial<InstrumentField> & { name: string; path: string; type: string }): InstrumentField => ({
  source: "PROCESS", description: o.label ?? o.name, label: o.name, hint: null, clauseSwitch: false, required: false, conditional: false, requiredWhenVariables: [],
  hasValue: false, class: "PROCESS_DECISION", rule: "INSTRUMENT", status: "OPTIONAL", editable: true, ...o,
} as InstrumentField);
const PRORROGA = f({ name: "decisao.aditivoProrrogacaoVigencia", path: "decisoes.aditivoProrrogacaoVigencia", type: "boolean", clauseSwitch: true });
const PERIODO = f({ name: "aditivo.periodoProrrogacao", path: "aditivo.periodoProrrogacao", type: "duration", conditional: true, requiredWhenVariables: ["decisao.aditivoProrrogacaoVigencia"], requiredWhen: { op: "eq", var: "decisao.aditivoProrrogacaoVigencia", value: true } as never });
const FINAL = f({ name: "aditivo.finalidadeResumida", path: "aditivo.finalidadeResumida", type: "string", required: true, status: "PENDING" });
const EXTERNO = f({ name: "aditivo.seguradoraRepresentante", path: "aditivo.seguradoraRepresentante", type: "string", conditional: true, requiredWhenVariables: ["contrato.seguroGarantiaComRetomada"], requiredWhen: { op: "eq", var: "contrato.seguroGarantiaComRetomada", value: true } as never, hint: "Seguro com retomada: Sim" });
const section = (fields: InstrumentField[]): InstrumentSection => ({ revision: 2, fields, pendingRequired: 0 });
const known = new Set([PRORROGA, PERIODO, FINAL].map((x) => x.name));

describe("instrumentFields — condicionais ao vivo e pendências (mesma DSL da preparação do Edital)", () => {
  it("campo da prorrogação só aparece e só é exigido com a cláusula de prorrogação marcada (registrada ou digitada)", () => {
    const s = section([PRORROGA, PERIODO, FINAL]);
    expect(visibility(PERIODO, known, {})).toBe("HIDDEN");
    const live = liveFacts({}, [s], { i: { "decisoes.aditivoProrrogacaoVigencia": "true" } }, () => "i");
    expect(visibility(PERIODO, known, live)).toBe("SHOWN");
    expect(missingNow(s, {}, known, live).map((x) => x.name)).toEqual(["aditivo.periodoProrrogacao", "aditivo.finalidadeResumida"]);
    expect(missingNow(s, { "aditivo.finalidadeResumida": "Prorrogação sintética" }, known, {}).length).toBe(0);
  });
  it("condicional que depende de dado de FORA desta tela fica visível (opcional, com o 'exigido quando'), nunca escondida em silêncio", () => {
    expect(visibility(EXTERNO, known, {})).toBe("SHOWN");
    expect(missingNow(section([EXTERNO]), {}, known, {})).toEqual([]);
  });
  it("seção COMPLETA: campos tocados + valores registrados dos demais (inclusive ocultos), nada inventado", () => {
    const stored = { ...PERIODO, hasValue: true, currentValue: { amount: 6, unit: "month" } };
    const out = sectionPayload(section([PRORROGA, stored, FINAL]), { "aditivo.finalidadeResumida": "Finalidade sintética" });
    expect(out.errors).toEqual({});
    expect(out.fields).toEqual({ "aditivo.periodoProrrogacao": { amount: 6, unit: "month" }, "aditivo.finalidadeResumida": "Finalidade sintética" });
  });
  it("mensagens do servidor sem códigos internos", () => {
    expect(plainMessage("TEMPLATE_NOT_BOUND: nenhum modelo vigente vinculado a este tipo/escopo")).toBe("Nenhum modelo vigente vinculado a este tipo/escopo");
    expect(plainMessage("A decisão foi alterada (DECISION_STALE_REVISION).")).toBe("A decisão foi alterada.");
  });
  it("sem mudança real não há gravação (sem confirmação redundante)", () => {
    const stored = { ...FINAL, hasValue: true, currentValue: "Igual" };
    expect(hasChanges(section([stored]), { "aditivo.finalidadeResumida": "Igual" })).toBe(false);
    expect(hasChanges(section([stored]), { "aditivo.finalidadeResumida": "Outra" })).toBe(true);
  });
});

const st = vi.hoisted(() => ({ platformAdmin: false, data: undefined as unknown, role: "manager" as string }));
const mutation = vi.hoisted(() => () => ({ mutateAsync: async () => ({}), isPending: false }));
vi.mock("../../lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ contractWorkspace: { addendumComposedTerm: { invalidate: () => {} } } }),
    contractWorkspace: { instrumentFieldsState: { useQuery: () => ({ data: st.data, isLoading: false, error: null, refetch: async () => {} }) } },
    institutionalTemplates: { governed: { recordInstrumentFields: { useMutation: mutation }, recordContractFields: { useMutation: mutation } }, compose: { generate: { useMutation: mutation } } },
  },
}));
vi.mock("../procurement/DraftSnapshotExportDialog", () => ({ default: () => null }));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: (min: string) => !st.platformAdmin && (st.role === min || st.role === "owner" || (min === "operator" && st.role === "manager")), hasRole: (min: string) => st.role === min || st.role === "owner" || (min === "operator" && st.role === "manager") }) }));
(globalThis as { React?: typeof React }).React = React;
import InstrumentFieldsPanel from "./InstrumentFieldsPanel";

const READY = {
  status: "READY", documentKind: "aditivo", catalogVersion: "termo-aditivo/1.0.0-draft.c2", templateRevisionId: "tr1", draftLegalOpinionId: null,
  instrument: { kind: "aditivo", id: "ad1", sequence: 1, status: "minuta", contractId: "c1", contractNumber: "00001/2026", processId: "p1" },
  sections: { instrument: { revision: 0, pendingRequired: 1, fields: [PRORROGA, PERIODO, FINAL] }, contract: { revision: 3, pendingRequired: 0, fields: [] } },
  facts: {}, canonical: [{ label: "Contrato", value: "00001/2026" }, { label: "Termo aditivo nº", value: "1" }],
  legacyProcessFields: ["Finalidade do aditivo em uma frase"], draft: null, review: null,
};
const render = () => renderToStaticMarkup(createElement(InstrumentFieldsPanel, { contractId: "c1", kind: "aditivo", instrumentId: "ad1", defaultOpen: true }));

describe("InstrumentFieldsPanel — linguagem do servidor público, contexto somente leitura e papéis", () => {
  beforeEach(() => { st.data = READY; st.role = "manager"; st.platformAdmin = false; });
  it("administrador da plataforma (owner projetado, sem vínculo real): não vê o registro institucional; pode compor", () => {
    st.role = "owner"; st.platformAdmin = true;
    const html = render();
    expect(html).not.toContain("Registrar dados do termo aditivo</button>");
    expect(html).toContain("feito por gestor(a) do órgão");
    expect(html).toContain("Elaborar a minuta pelo modelo");
  });
  it("mostra o contexto conhecido (sem redigitação), as pendências por rótulo e o botão com a ação exata", () => {
    const html = render();
    expect(html).toContain("00001/2026");
    expect(html).toContain("Falta(m) 1: aditivo.finalidadeResumida");
    expect(html).toContain("Registrar dados do termo aditivo");
    expect(html).toContain("Elaborar a minuta pelo modelo");
    expect(html).not.toContain("aditivo.periodoProrrogacao\"");           // condicional oculta sem a cláusula
    expect(html).not.toMatch(/JSON|chave|Confirmo/i);
    expect(html).toContain("não aprova, não formaliza e não assina");
  });
  it("minuta primeiro: elaborar e ler vêm antes; os dados ficam recolhidos, com a contagem, e a divergência já vem aberta", () => {
    st.data = { ...READY, draft: { id: "d1", title: "Minuta sintética", content: "Cláusula sintética [REVISAR: prazo]", contentHash: "h", processId: "p1", subjectKind: "licitacao" }, review: { status: "BLOCKED", issues: [{ code: "DRAFT_GAP_MISSING_VALUE", message: "aditivo.x: dado ainda não informado" }, { code: "DRAFT_FACT_NOT_REGISTERED", message: "registre para emitir" }], unresolvedMarkers: 1 } };
    const html = render();
    expect(html).not.toContain("instrument-draft-stale");   // lacuna da primeira minuta não é minuta desatualizada
    st.data = { ...(st.data as object), review: { status: "BLOCKED", issues: [{ code: "SOURCE_CHANGED", message: "as fontes mudaram" }], unresolvedMarkers: 1 } };
    expect(render()).toContain("instrument-draft-stale");
    const order = ["Recompor a minuta com os dados atuais", "Cláusula sintética [REVISAR: prazo]", "Dados deste termo aditivo (1 pendente)"].map((t) => html.indexOf(t));
    expect(order.every((x) => x >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain("Exportar PDF/DOCX");
    expect(html).toContain('aria-expanded="false"');
    const divergent = { ...FINAL, hasValue: true, currentValue: "Antiga", suggestion: { status: "DIVERGENTE", value: "Nova", display: "Nova", origin: "Aditivo", nature: "REGISTRADO" } } as InstrumentField;
    st.data = { ...READY, sections: { ...READY.sections, instrument: { revision: 1, pendingRequired: 0, fields: [divergent] } } };
    expect(render()).toContain('aria-expanded="true"');
  });
  it("dados antigos do processo: aviso de que não são usados nem copiados", () => {
    expect(render()).toContain("Eles não são usados nem copiados");
  });
  it("operador: vê os dados e pode compor, mas não registra", () => {
    st.role = "operator";
    const html = render();
    expect(html).not.toContain("Registrar dados do termo aditivo</button>");
    expect(html).toContain("feito por gestor(a) do órgão");
    expect(html).toContain("Elaborar a minuta pelo modelo");
  });
  it("modelo indisponível: explica, não inventa campos", () => {
    st.data = { status: "UNAVAILABLE", instrument: READY.instrument, reason: "TEMPLATE_NOT_BOUND" };
    expect(render()).toContain("indisponível: TEMPLATE_NOT_BOUND");
  });
});

describe("instrumentFields — dados já registrados oferecidos ao termo (LG-OVERNIGHT-C3-FAST-DOMAINS-01)", () => {
  const sug = (over: Partial<NonNullable<InstrumentField["suggestion"]>> = {}) => ({ status: "SUGERIDO" as const, value: "12.500,00", display: "12.500,00", origin: "Aditivo", nature: "REGISTRADO" as const, ...over });
  const blank = f({ name: "a", path: "a", type: "string", suggestion: sug() });
  it("preenche em lote só o que está em branco e ninguém está digitando; divergência fica para escolha individual", () => {
    const filled = f({ name: "b", path: "b", type: "string", hasValue: true, currentValue: "x", suggestion: sug() });
    const divergent = f({ name: "c", path: "c", type: "string", hasValue: true, currentValue: "x", suggestion: sug({ status: "DIVERGENTE" }) });
    const none = f({ name: "d", path: "d", type: "string" });
    expect(usableSuggestions([blank, filled, divergent, none], {}).map((x) => x.path)).toEqual(["a"]);
    expect(usableSuggestions([blank], { a: "digitando" })).toEqual([]);
    expect(usableSuggestions([f({ name: "t", path: "t", type: "table", suggestion: sug({ incomplete: true }) })], {})).toEqual([]);
  });
  it("o valor em centavos volta ao servidor igual ao sugerido", () => {
    const money = f({ name: "m", path: "m", type: "money", suggestion: sug({ value: 1350000, display: "R$ 13.500,00" }) });
    expect(sectionPayload(section([money]), { m: suggestionFormValue(money) })).toEqual({ fields: { m: 1350000 }, errors: {} });
  });
});
