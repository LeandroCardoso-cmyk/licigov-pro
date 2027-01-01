/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 — painel do ciclo de vida do contrato: assinatura ≠ formalização ≠ divulgação ≠ eficácia (rótulos),
 * hipóteses de extinção com as referências exigidas, ações institucionais só com vínculo real, texto do botão = ação registrada.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EFFECTIVENESS_LABEL, EXTINCTION_OPTIONS, activationGaps, signaturePayload } from "./contractLifecycle";

describe("contractLifecycle — puro", () => {
  it("eficácia nunca é presumida da assinatura; cada rótulo diz o que foi registrado", () => {
    expect(EFFECTIVENESS_LABEL.PENDENTE_DIVULGACAO_PNCP).toMatch(/Eficácia pendente/);
    expect(EFFECTIVENESS_LABEL.DIVULGACAO_PNCP_REGISTRADA).toMatch(/não verificada/);
    expect(EFFECTIVENESS_LABEL.DECLARADO_FORA_DO_SISTEMA).toMatch(/declarados/);
  });
  it("hipóteses de extinção não são equivalentes: unilateral exige fundamento, autorização e contraditório", () => {
    expect(EXTINCTION_OPTIONS.find((o) => o.value === "extincao_unilateral")!.requires).toEqual(["legalBasis", "authorizationReference", "dueProcessReference"]);
    expect(EXTINCTION_OPTIONS.find((o) => o.value === "extincao_consensual")!.requires).toEqual(["authorizationReference", "agreementReference"]);
  });
  it("assinatura: signatários vazios removidos; pendências orientam sem inventar dados", () => {
    expect(signaturePayload({ signedOn: "2026-12-01", reference: " Contrato 1 ", signatories: [{ name: "A", role: "B" }, { name: "", role: "" }] }).signatories).toHaveLength(1);
    expect(activationGaps({ authorityName: "", authorityRole: "", signedOn: "", reference: "", signatories: [] })).toHaveLength(4);
  });
});

const st = vi.hoisted(() => ({ data: undefined as unknown, role: "manager", platformAdmin: false }));
const mutation = vi.hoisted(() => () => ({ mutate: () => {}, isPending: false, data: undefined, error: null }));
vi.mock("../../lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ contractWorkspace: { loadContract: { invalidate: () => {} } } }),
    contractWorkspace: {
      contractLifecycleState: { useQuery: () => ({ data: st.data, isLoading: false, error: null, refetch: () => {} }) },
      recordContractExternalLegalOpinion: { useMutation: mutation }, activateContract: { useMutation: mutation },
      registerContractPublication: { useMutation: mutation }, extinguishContract: { useMutation: mutation }, requestLegalOpinion: { useMutation: mutation },
    },
  },
}));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({
  hasRole: (min: string) => st.role === "owner" || st.role === min || (min === "operator" && st.role === "manager"),
  hasInstitutionalRole: (min: string) => !st.platformAdmin && (st.role === "owner" || st.role === min || (min === "operator" && st.role === "manager")),
}) }));
(globalThis as { React?: typeof React }).React = React;
import ContractLifecyclePanel from "./ContractLifecyclePanel";

const base = {
  contractId: "c1", status: "minuta", originType: "processo_licitatorio", updatedAt: "2026-12-01T00:00:00.000Z", mode: "interno",
  term: { documentId: "od1", version: 2, contentHash: "ab".repeat(32) }, missingFields: [], legalControl: { current: null, revision: 0 },
  activation: null, publication: null, extinction: null, effectiveness: "SEM_FORMALIZACAO", publicationDeadline: "20 dias úteis", apostilleFormalizations: [], apostilleTerms: [], internalOpinions: [] as unknown[], termDivergence: [] as unknown[],
};
const render = () => renderToStaticMarkup(createElement(ContractLifecyclePanel, { contractId: "c1" }));

describe("ContractLifecyclePanel — jornadas sem chamada técnica", () => {
  beforeEach(() => { st.data = base; st.role = "manager"; st.platformAdmin = false; });
  it("minuta divergente do registro: mostra os dois valores e pede uma confirmação explícita; sem divergência nada aparece", () => {
    st.data = { ...base, termDivergence: [{ field: "valor", inTerm: "1000.00", inRecord: "2000.00" }] };
    const html = render();
    expect(html.replace(/\u00a0/g, " ")).toContain("valor: na minuta “R$ 1.000,00”, no registro “R$ 2.000,00”");
    st.data = base;
    expect(render()).not.toContain("na minuta “");
  });
  it("minuta interna: controle jurídico SOBRE A VERSÃO e formalização da versão exata", () => {
    const html = render();
    expect(html).toContain("Minuta vigente: versão 2");
    expect(html).toContain("Registrar parecer sobre esta versão da minuta");
    expect(html).toContain("Registrar formalização do contrato (versão 2)");
    expect(html).not.toMatch(/Confirmo|aprova(ç|c)ão/i);
  });
  it("OPERATIONAL-STABILIZATION-01 — parecer interno: pedido sobre a versão vigente e seleção só do parecer vinculado e conclusivo", () => {
    st.data = { ...base, internalOpinions: [
      { requestId: "req-ok", requestedAt: "2026-12-10T12:00:00.000Z", status: "COMPLETED", conclusion: "favoravel", governed: true, termVersion: 2, binding: "corresponde", eligible: true },
      { requestId: "req-old", requestedAt: "2026-12-09T12:00:00.000Z", status: "COMPLETED", conclusion: "favoravel", governed: true, termVersion: 1, binding: "outra_versao", eligible: false },
      { requestId: "req-nohash", requestedAt: "2026-12-11T01:30:00.000Z", status: "COMPLETED", conclusion: "favoravel", governed: true, termVersion: 2, binding: "sem_vinculo", eligible: false },
    ] };
    const html = render();
    expect(html).toContain("Solicitar parecer jurídico interno sobre a versão 2");
    expect(html).toMatch(/<option value="req-ok">Solicitação de 10\/12\/2026 — v2 — favoravel<\/option>/);
    expect(html).toMatch(/<option value="req-old" disabled="">[^<]*\(outra versão da minuta\)<\/option>/);
    // 01:30 UTC de 11/12 = 22:30 de 10/12 em Brasília (data civil, não o recorte UTC); sem hash ≠ outra versão
    expect(html).toMatch(/<option value="req-nohash" disabled="">Solicitação de 10\/12\/2026 — v2 — favoravel \(sem vínculo verificável com a versão\)<\/option>/);
    expect(html).not.toContain("nº da solicitação"); // sem digitar identificador técnico
  });
  it("administrador da plataforma (owner projetado, sem vínculo real): não vê a formalização", () => {
    st.role = "owner"; st.platformAdmin = true;
    const html = render();
    expect(html).not.toContain("Registrar formalização do contrato");
    expect(html).toContain("registrada por gestor(a) do órgão");
  });
  it("contrato externo: ingresso declarado, sem atos retroativos", () => {
    st.data = { ...base, mode: "externo", originType: "externo", term: null };
    const html = render();
    expect(html).toContain("Registrar ingresso do contrato externo");
    expect(html).toContain("DECLARADO");
  });
  it("vigente: divulgação e extinção; eficácia pendente com o prazo legal", () => {
    st.data = { ...base, status: "vigente", effectiveness: "PENDENTE_DIVULGACAO_PNCP", activation: { id: "a", outcome: "formalizado_interno", signedOn: "2026-12-01", reference: "Contrato 1", authority: "X (Y)", payload: null } };
    const html = render();
    expect(html).toContain("Eficácia pendente");
    expect(html).toContain("Registrar divulgação no PNCP");
    expect(html).toContain("Registrar extinção — Término do prazo de vigência");
    expect(html).not.toContain("Registrar formalização do contrato");
  });
  it("terminal: sem ações; extinção exibida", () => {
    st.data = { ...base, status: "rescindido", effectiveness: "DIVULGACAO_PNCP_REGISTRADA", extinction: { id: "e", hypothesis: "extincao_consensual", effectiveOn: "2026-12-10", authority: "X (Y)" } };
    const html = render();
    expect(html).toContain("Extinção registrada (extincao_consensual)");
    expect(html).not.toContain("Registrar extinção —");
  });
});
