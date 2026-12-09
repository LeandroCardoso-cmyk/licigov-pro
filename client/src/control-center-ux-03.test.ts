/**
 * ADMIN-UX-03 — interface do Control Center: formulário "Dados da empresa", condições da proposta e painel de custo de IA
 * (regras puras; ambiente node, sem DOM).
 */
import { describe, it, expect } from "vitest";
import {
  applyFieldMask,
  conditionsForProposalForm,
  emptySupplierForm,
  formFromProfile,
  supplierFormDirty,
  toProfileInput,
} from "@/components/control-center/supplierProfileForm";
import { fillEmptyConditions } from "@/pages/control-center/client-commercial/ClientProposalsCard";
import { coverageLabel, formatEffective, formatMicroUsd, formatUsdPerMTok, retroLabel } from "@/components/control-center/OwnerInsights";

const profile = {
  legalName: "Fornecedora Sintética Ltda",
  tradeName: null,
  cnpj: "11222333000181",
  cep: "01001000",
  phone: "1133334444",
  uf: "SP",
  defaultConditions: { payment: "Mensal, 30 dias", notes: null },
};

describe("formulário Dados da empresa", () => {
  it("carrega o cadastro com máscara e campos ausentes vazios (nunca inventados)", () => {
    const f = formFromProfile(profile);
    expect(f.cnpj).toBe("11.222.333/0001-81");
    expect(f.cep).toBe("01001-000");
    expect(f.phone).toBe("(11) 3333-4444");
    expect(f.tradeName).toBe("");
    expect(f.conditions.payment).toBe("Mensal, 30 dias");
    expect(f.conditions.notes).toBe("");
    expect(formFromProfile(null)).toEqual(emptySupplierForm());
  });

  it("máscaras de digitação por campo", () => {
    expect(applyFieldMask("cnpj", "11222333000181")).toBe("11.222.333/0001-81");
    expect(applyFieldMask("cep", "01001000")).toBe("01001-000");
    expect(applyFieldMask("phone", "11999998888")).toBe("(11) 99999-8888");
    expect(applyFieldMask("uf", "spx")).toBe("SP");
    expect(applyFieldMask("legalName", "  livre ")).toBe("  livre ");
  });

  it("entrada do servidor: vazio vira null (sem texto inventado)", () => {
    const input = toProfileInput(formFromProfile(profile));
    expect(input.tradeName).toBeNull();
    expect(input.legalName).toBe("Fornecedora Sintética Ltda");
    expect(input.defaultConditions).toMatchObject({ payment: "Mensal, 30 dias", notes: null, training: null });
  });

  it("alterações não salvas ignoram só espaços", () => {
    const base = formFromProfile(profile);
    expect(supplierFormDirty({ ...base, legalName: " Fornecedora  Sintética Ltda " }, base)).toBe(false);
    expect(supplierFormDirty({ ...base, legalName: "Outra" }, base)).toBe(true);
    expect(supplierFormDirty({ ...base, conditions: { ...base.conditions, training: "8h" } }, base)).toBe(true);
  });
});

describe("condições da proposta", () => {
  it("padrões do cadastro preenchem o formulário; sem cadastro tudo vazio", () => {
    expect(conditionsForProposalForm(profile.defaultConditions).payment).toBe("Mensal, 30 dias");
    expect(Object.values(conditionsForProposalForm(null)).every((v) => v === "")).toBe(true);
  });

  it("preencher com o padrão nunca sobrescreve o que a proposta já tem", () => {
    const current = { ...conditionsForProposalForm(null), payment: "À vista (específico da proposta)" };
    const out = fillEmptyConditions(current, { payment: "Mensal", support: "Horário comercial" });
    expect(out.payment).toBe("À vista (específico da proposta)");
    expect(out.support).toBe("Horário comercial");
    expect(out.training).toBe("");
    expect(fillEmptyConditions(current, null)).toEqual(current);
  });
});

describe("painel de custo de IA", () => {
  it("tarifa por 1M tokens e vigência em UTC explícita", () => {
    expect(formatUsdPerMTok(750)).toBe("US$ 0.75");
    expect(formatUsdPerMTok(7500)).toBe("US$ 7.50");
    expect(formatUsdPerMTok(null)).toBe("não verificado");
    expect(formatEffective("2027-01-01T00:00:00Z", "—")).toBe("01/01/2027 00:00 UTC");
    expect(formatEffective(null, "sem data de início publicada")).toBe("sem data de início publicada");
  });

  it("custos minúsculos não viram zero", () => {
    expect(formatMicroUsd(1)).toBe("US$ 0.000001");
    expect(formatMicroUsd(0)).toBe("US$ 0.00");
    expect(formatMicroUsd(1_234_567)).toBe("US$ 1.2346");
  });

  it("cobertura separa custo registrado, retrospectivo e desconhecido", () => {
    const row = { calls: 4, unmeteredCalls: 1, unpricedCalls: 2, inputTokens: 600, outputTokens: 400, pricedTokens: 500, retroTokens: 300, retroCalls: 1, unknownCostCalls: 1 };
    const label = coverageLabel(row);
    expect(label).toContain("50% dos tokens medidos com custo registrado");
    expect(label).toContain("30% só com estimativa retrospectiva");
    expect(label).toContain("20% sem tarifa (custo desconhecido, 1 chamada(s))");
    expect(label).toContain("1 chamada(s) sem medição de tokens");
    expect(coverageLabel({ ...row, calls: 0 })).toBe("Sem chamadas no período.");
  });

  it("estimativa retrospectiva é rotulada e nunca somada", () => {
    expect(retroLabel({ retroCalls: 0, retroCostMicroUsd: 0 })).toBeNull();
    expect(retroLabel({ retroCalls: 2, retroCostMicroUsd: 1500 })).toBe("+ US$ 0.0015 estimativa retrospectiva (2 chamada(s), não somada)");
  });
});
