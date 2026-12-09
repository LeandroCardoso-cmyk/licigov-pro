/**
 * ADMIN-UX-02 — interface do Control Center (regras puras e marcação estática; ambiente node, sem DOM).
 */
import { describe, it, expect } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyCnpjLookup } from "@/components/control-center/cnpjLookup";
import { shouldSuggestActiveStatus } from "@/components/control-center/clientStatusSuggestionRule";
import { filterMunicipalityNames } from "@/components/control-center/LocationFields";
import { FinanceInvoiceItem, type FinanceInvoiceView } from "@/components/control-center/FinanceInvoiceItem";
import { TruncatedSelectTrigger } from "@/components/control-center/TruncatedSelectTrigger";
import { Select } from "@/components/ui/select";
import { centsToReaisInput, formatCents } from "@/components/control-center/commercialUi";
import { hasPendingClientEdits, reconcileClientEdit } from "@/components/control-center/clientEditState";
import { applyProposalPrefill, withSuggestedEnd } from "@/pages/control-center/client-commercial/ClientContractsCard";
import { draftProposalGlobal } from "@/pages/control-center/client-commercial/ClientProposalsCard";

void React;

describe("UX-06 — consulta de CNPJ preenche só campos vazios", () => {
  const data = { legalName: "EMPRESA SINTETICA LTDA", tradeName: null, registrationStatus: "ATIVA", uf: "PR", municipio: "Curitiba", municipioMatchesIbge: true };
  it("formulário vazio: preenche razão social, UF e município", () => {
    const r = applyCnpjLookup({ legalName: "", uf: "", municipio: "", cnpj: "x" }, data);
    expect(r.next).toEqual({ legalName: "EMPRESA SINTETICA LTDA", uf: "PR", municipio: "Curitiba", cnpj: "x" });
    expect(r.filled.map((f) => f.field)).toEqual(["legalName", "uf", "municipio"]);
    expect(r.kept).toEqual([]);
  });
  it("o que o usuário digitou é mantido e apontado como divergência", () => {
    const r = applyCnpjLookup({ legalName: "Prefeitura Sintética", uf: "PR", municipio: "" }, data);
    expect(r.next.legalName).toBe("Prefeitura Sintética");
    expect(r.kept).toEqual([{ field: "legalName", label: "Razão social", current: "Prefeitura Sintética", found: "EMPRESA SINTETICA LTDA" }]);
    expect(r.next.municipio).toBe("Curitiba");
  });
  it("não preenche município de outra UF", () => {
    const r = applyCnpjLookup({ legalName: "", uf: "SP", municipio: "" }, data);
    expect(r.next).toMatchObject({ uf: "SP", municipio: "" });
    expect(r.kept.map((k) => k.field)).toEqual(["uf"]);
  });
});

describe("UX-19 — sugestão de situação não vinculante", () => {
  const active = { status: "active", displayState: "active", contractNumber: "CT-1" };
  it("sugere só para prospecção/implantação com contrato vigente", () => {
    expect(shouldSuggestActiveStatus("prospect", [active])).toEqual({ contractNumber: "CT-1" });
    expect(shouldSuggestActiveStatus("onboarding", [{ ...active, displayState: "expiring_soon" }])).toEqual({ contractNumber: "CT-1" });
    expect(shouldSuggestActiveStatus("active", [active])).toBeNull();
    expect(shouldSuggestActiveStatus("suspended", [active])).toBeNull();
    expect(shouldSuggestActiveStatus("terminated", [active])).toBeNull();
    expect(shouldSuggestActiveStatus("prospect", [{ ...active, status: "draft", displayState: "draft" }])).toBeNull();
    expect(shouldSuggestActiveStatus("prospect", [{ ...active, displayState: "expired" }])).toBeNull();
    expect(shouldSuggestActiveStatus("prospect", [{ ...active, status: "terminated", displayState: "terminated" }])).toBeNull();
    expect(shouldSuggestActiveStatus("prospect", [])).toBeNull();
  });
});

describe("UX-05 — busca de município", () => {
  const names = ["Curitiba", "Curiúva", "São José dos Pinhais", "Ponta Grossa", "Bocaiúva do Sul"];
  it("sem acento/caixa, prefixo antes de 'contém', com limite", () => {
    expect(filterMunicipalityNames(names, "curi").items).toEqual(["Curitiba", "Curiúva"]);
    expect(filterMunicipalityNames(names, "sao jose").items).toEqual(["São José dos Pinhais"]);
    expect(filterMunicipalityNames(names, "uva").items).toEqual(["Curiúva", "Bocaiúva do Sul"]);
    expect(filterMunicipalityNames(names, "", 2)).toEqual({ items: ["Curitiba", "Curiúva"], truncated: true });
    expect(filterMunicipalityNames(names, "xyz").items).toEqual([]);
  });
});

describe("UX-10 / UX-13 / UX-14 — formulários comerciais", () => {
  it("valor global ao vivo pela regra do servidor", () => {
    expect(draftProposalGlobal({ amountReais: "1.500,50", billingPeriod: "monthly", termMonths: "12" })).toEqual({ cents: 1_800_600, reason: null });
    expect(draftProposalGlobal({ amountReais: "1500,5", billingPeriod: "monthly", termMonths: "12" }).cents).toBe(1_800_600);
    expect(draftProposalGlobal({ amountReais: "", billingPeriod: "monthly", termMonths: "12" })).toMatchObject({ cents: null, reason: expect.stringMatching(/valor/) });
    expect(draftProposalGlobal({ amountReais: "1.500,50", billingPeriod: "monthly", termMonths: "" })).toMatchObject({ cents: null, reason: expect.stringMatching(/prazo/) });
    expect(draftProposalGlobal({ amountReais: "12.000,00", billingPeriod: "annual", termMonths: "18" }).cents).toBeNull();
    expect(draftProposalGlobal({ amountReais: "9.003,01", billingPeriod: "one_time", termMonths: "" }).cents).toBe(900_301);
  });
  it("valores exibidos e pré-preenchidos no padrão 1.500,50", () => {
    expect(formatCents(150_050)).toBe("R$ 1.500,50");
    expect(formatCents(1)).toBe("R$ 0,01");
    expect(centsToReaisInput(1_800_600)).toBe("18.006,00");
    expect(centsToReaisInput(144_798)).toBe("1.447,98");
    expect(centsToReaisInput(null)).toBe("");
  });
  it("término sugerido acompanha o início, mas nunca sobrescreve data manual", () => {
    const base = { proposalId: "1", contractNumber: "", object: "", signedOn: "", startsOn: "2026-12-08", endsOn: "", totalReais: "", monthlyReais: "", termMonths: 12, endsOnTouched: false, amountsFromProposal: false };
    expect(withSuggestedEnd(base).endsOn).toBe("2027-12-07");
    expect(withSuggestedEnd({ ...base, startsOn: "2027-01-31", termMonths: 1 }).endsOn).toBe("2027-02-28");
    expect(withSuggestedEnd({ ...base, endsOn: "2027-06-30", endsOnTouched: true }).endsOn).toBe("2027-06-30");
    expect(withSuggestedEnd({ ...base, termMonths: null }).endsOn).toBe("");
    expect(withSuggestedEnd({ ...base, startsOn: "" }).endsOn).toBe("");
  });
  it("trocar ou desvincular a proposta não deixa valor/término de outra proposta; valor digitado e data manual ficam", () => {
    const empty = { proposalId: "", contractNumber: "", object: "", signedOn: "", startsOn: "2026-12-08", endsOn: "", totalReais: "", monthlyReais: "", termMonths: null, endsOnTouched: false, amountsFromProposal: false };
    const monthly = { id: 1, title: "Proposta mensal sintética", scope: null, amountCents: 150_050, billingPeriod: "monthly", termMonths: 12 };
    const annualFrac = { id: 2, title: "Proposta anual sintética", scope: null, amountCents: 1_000_000, billingPeriod: "annual", termMonths: 18 };
    const a = applyProposalPrefill(empty, monthly);
    expect(a).toMatchObject({ proposalId: "1", totalReais: "18.006,00", monthlyReais: "1.500,50", endsOn: "2027-12-07", amountsFromProposal: true });
    const b = applyProposalPrefill(a, annualFrac); // global não calculável: não herda 18.006,00 da proposta anterior
    expect(b).toMatchObject({ proposalId: "2", totalReais: "", monthlyReais: "", amountsFromProposal: false });
    expect(b.endsOn).toBe("2028-06-07"); // sugestão recalculada pelo prazo da NOVA proposta (18 meses)
    const c = applyProposalPrefill(a, undefined); // desvincular
    expect(c).toMatchObject({ proposalId: "", totalReais: "", monthlyReais: "", endsOn: "", termMonths: null });
    const typed = applyProposalPrefill({ ...a, totalReais: "20.000,00", amountsFromProposal: false, endsOn: "2027-06-30", endsOnTouched: true }, annualFrac);
    expect(typed).toMatchObject({ totalReais: "20.000,00", endsOn: "2027-06-30" });
  });
});

describe("UX-12 / UX-15 — seletor sem transbordo", () => {
  it("gatilho ocupa a coluna, trunca o valor e expõe o texto completo", () => {
    const longText = "Nº 3 — Proposta sintética com título muito longo para caber na coluna do formulário (R$ 18.006,00)";
    const html = renderToStaticMarkup(createElement(Select, { value: "x" }, createElement(TruncatedSelectTrigger, { fullText: longText, testId: "t" })));
    expect(html).toContain("w-full");
    expect(html).toContain("min-w-0");
    expect(html).toContain("truncate");
    expect(html).toContain(`title="${longText}"`);
  });
});

describe("UX-16 / UX-17 / UX-18 — histórico de notas e recebimentos", () => {
  const base: FinanceInvoiceView = {
    id: 10, competence: "2026-11", invoiceNumber: "NF-1", issuedOn: "2026-11-30", dueOn: "2027-01-10", grossCents: 150_050, netCents: 144_798,
    status: "issued", statusReason: null, receivedCents: 10_000, outstandingCents: 134_798, paymentState: "partially_paid",
    receipts: [
      { id: 1, receivedOn: "2026-12-01", amountCents: 10_000, reference: "OB-2026-000123-REFERENCIA-BANCARIA-MUITO-LONGA-SEM-ESPACOS-0001", status: "confirmed", statusReason: null, files: [] },
      { id: 2, receivedOn: "2026-12-02", amountCents: 20_000, reference: null, status: "reversed", statusReason: "Crédito devolvido pelo banco (sintético)", files: [] },
    ],
    files: [],
  };
  const render = (invoice: FinanceInvoiceView) => renderToStaticMarkup(createElement(FinanceInvoiceItem, {
    invoice, paymentLabel: (s: string) => ({ cancelled: "Cancelada", partially_paid: "Parcialmente recebida" } as Record<string, string>)[s] ?? s,
    onDownload: async () => ({ url: "" }), renderAttach: () => createElement("span", { "data-attach": "1" }, "Anexar"),
    onRegisterReceipt: () => {}, onCancel: () => {}, onReverseReceipt: () => {},
  }));

  it("estornado: selo próprio, riscado só no valor, justificativa em área própria, sem novo estorno", () => {
    const html = render(base);
    expect(html).toContain("Estornado");
    expect(html).toMatch(/data-testid="receipt-2-amount"[^>]*class="[^"]*line-through|class="[^"]*line-through[^"]*"[^>]*data-testid="receipt-2-amount"/);
    expect(html).not.toMatch(/<li[^>]*line-through/);
    expect(html).toContain('data-testid="receipt-2-reverse-reason"');
    expect(html).toContain("Crédito devolvido pelo banco (sintético)");
    expect(html).toContain('data-testid="receipt-1-reverse"');
    expect(html).not.toContain('data-testid="receipt-2-reverse"');
    expect(html).toContain("break-all");
    expect(html).toContain("não informada");
  });
  it("cancelada: selo, sem opacidade, justificativa própria, histórico preservado e nenhuma operação", () => {
    const html = render({ ...base, status: "cancelled", paymentState: "cancelled", statusReason: "Número digitado errado (sintético)", outstandingCents: 0, receivedCents: 0 });
    expect(html).toContain("Cancelada");
    expect(html).not.toContain("opacity-60");
    expect(html).toContain('data-testid="invoice-10-cancel-reason"');
    expect(html).toContain("Número digitado errado (sintético)");
    expect(html).toContain("nota substituta");
    expect(html).toContain('data-testid="invoice-10-receipts"');
    expect(html).not.toContain("Registrar recebimento");
    expect(html).not.toContain("Cancelar nota");
    expect(html).not.toContain('data-attach="1"');
    expect(html).not.toContain('data-testid="receipt-1-reverse"');
    expect(html).toMatch(/dark:text-amber-100/);
  });
  it("nota ativa mostra bruto, retenções e líquido; ações separadas do conteúdo", () => {
    const html = render(base);
    expect(html).toContain("R$ 1.500,50");
    expect(html).toContain("R$ 52,52");
    expect(html).toContain("R$ 1.447,98");
    expect(html).toContain("Registrar recebimento");
    expect(html).toContain("Cancelar nota");
  });
});

describe("ADMIN-UX-02 — alterações não salvas sobrevivem à mudança de situação comercial (sugestão e seletor)", () => {
  const server = (over: Partial<Parameters<typeof reconcileClientEdit>[1]> = {}) => ({
    rowVersion: 4, legalName: "Prefeitura Sintética de Teste", cnpj: null, uf: "PR", municipio: "Vila Horizonte",
    contactName: null, contactRole: null, contactEmail: null, contactPhone: null, notes: null, ...over,
  });
  it("sem alterações pendentes o formulário acompanha o servidor (sem confirmação extra)", () => {
    const a = reconcileClientEdit(null, server());
    expect(hasPendingClientEdits(a)).toBe(false);
    const b = reconcileClientEdit(a, server({ rowVersion: 5, notes: "nota gravada em outra sessão" }));
    expect(b).toMatchObject({ baseVersion: 5, stale: false });
    expect(b.edit.notes).toBe("nota gravada em outra sessão");
  });
  it("com alterações pendentes, mudar só a situação (nova versão, mesmos campos) preserva a edição e avança a versão-base", () => {
    const a = reconcileClientEdit(null, server());
    const typing = { ...a, edit: { ...a.edit, contactName: "Contato digitado e não salvo", notes: "rascunho" } };
    const afterStatus = reconcileClientEdit(typing, server({ rowVersion: 5 })); // setStatus: só a situação mudou
    expect(afterStatus.edit.contactName).toBe("Contato digitado e não salvo");
    expect(afterStatus.edit.notes).toBe("rascunho");
    expect(afterStatus).toMatchObject({ baseVersion: 5, stale: false });
    expect(hasPendingClientEdits(afterStatus)).toBe(true); // nada foi salvo automaticamente
  });
  it("edição concorrente dos campos: preserva o que foi digitado com a versão ANTIGA (CAS recusa) e só descarta por decisão explícita", () => {
    const a = reconcileClientEdit(null, server());
    const typing = { ...a, edit: { ...a.edit, notes: "minha nota" } };
    const concurrent = reconcileClientEdit(typing, server({ rowVersion: 5, contactName: "Alterado por outra pessoa" }));
    expect(concurrent).toMatchObject({ stale: true, baseVersion: 4 });
    expect(concurrent.edit.notes).toBe("minha nota");
    expect(concurrent.edit.contactName).toBe(""); // não mistura o dado da outra sessão no que será enviado
    // nova recarga não "limpa" o conflito em silêncio
    expect(reconcileClientEdit(concurrent, server({ rowVersion: 6, contactName: "Alterado por outra pessoa" }))).toMatchObject({ stale: true, baseVersion: 4 });
    const discarded = reconcileClientEdit(concurrent, server({ rowVersion: 6, contactName: "Alterado por outra pessoa" }), { force: true });
    expect(discarded).toMatchObject({ stale: false, baseVersion: 6 });
    expect(discarded.edit.contactName).toBe("Alterado por outra pessoa");
    expect(hasPendingClientEdits(discarded)).toBe(false);
  });
  it("desfazer a digitação volta a acompanhar o servidor; salvar com sucesso adota o que o servidor gravou", () => {
    const a = reconcileClientEdit(null, server());
    const undone = { ...a, edit: { ...a.edit } };
    expect(reconcileClientEdit(undone, server({ rowVersion: 5, notes: "x" })).edit.notes).toBe("x");
    const saved = reconcileClientEdit({ ...a, edit: { ...a.edit, notes: "  nota com espaços  " } }, server({ rowVersion: 5, notes: "nota com espaços" }), { force: true });
    expect(saved).toMatchObject({ baseVersion: 5, stale: false });
    expect(hasPendingClientEdits(saved)).toBe(false);
  });
});
