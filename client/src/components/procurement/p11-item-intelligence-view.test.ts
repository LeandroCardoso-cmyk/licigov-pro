import { describe, it, expect } from "vitest";
import { emptyStateMessage, noPriceText } from "./itemIntelligenceView";
import { canApplyImprovedDescription } from "./itemSpecificationView";
import { processPermissions } from "@/utils/orgPermissions";

describe("PROMPT 11 — exibição dos Itens Inteligentes sem Pesquisa de Preços", () => {
  it("sem cotação ⇒ 'Sem cotações' (nunca R$ 0,00); com cotação ⇒ exibe o valor", () => {
    expect(noPriceText(0)).toMatch(/Sem cotações/);
    expect(noPriceText(undefined)).toMatch(/análise financeira indisponível/);
    expect(noPriceText(2)).toBeNull();
  });

  it("estado vazio orienta conforme itens pendentes e papel — nunca exige Pesquisa de Preços", () => {
    expect(emptyStateMessage({ pendingContractItems: 0, canOperate: true, preparing: false })).toMatch(/não depende de preços/);
    expect(emptyStateMessage({ pendingContractItems: 0, canOperate: true, preparing: false })).not.toMatch(/Importe uma pesquisa de preços primeiro/);
    expect(emptyStateMessage({ pendingContractItems: 3, canOperate: true, preparing: true })).toMatch(/Preparando 3/);
    expect(emptyStateMessage({ pendingContractItems: 3, canOperate: false, preparing: false })).toMatch(/por um operador/);
  });

  it("descrição aprimorada só é aplicável revisada: vinculada, diferente, sem [definir: …]", () => {
    const base = { original: "Grampeador", hasContractItem: true };
    expect(canApplyImprovedDescription({ ...base, draft: "Grampeador de mesa, metal, capacidade [definir: nº de folhas]" }).ok).toBe(false);
    expect(canApplyImprovedDescription({ ...base, draft: "Grampeador" }).ok).toBe(false);
    expect(canApplyImprovedDescription({ ...base, draft: "  " }).ok).toBe(false);
    expect(canApplyImprovedDescription({ ...base, hasContractItem: false, draft: "Grampeador de mesa, metal, para 25 folhas" }).ok).toBe(false);
    expect(canApplyImprovedDescription({ ...base, draft: "Grampeador de mesa, metal, para 25 folhas" })).toEqual({ ok: true, reason: null });
  });
});

describe("PROMPT 11 / Frente E — permissões de experiência do Processo Licitatório (espelham o backend)", () => {
  it("viewer ⇒ somente leitura; operator autora; manager+ emite; papel desconhecido ⇒ nada", () => {
    expect(processPermissions("viewer")).toEqual({ canAuthor: false, canEmit: false, readOnly: true });
    expect(processPermissions("operator")).toEqual({ canAuthor: true, canEmit: false, readOnly: false });
    expect(processPermissions("manager")).toEqual({ canAuthor: true, canEmit: true, readOnly: false });
    expect(processPermissions("owner").canEmit).toBe(true);
    expect(processPermissions(null)).toEqual({ canAuthor: false, canEmit: false, readOnly: true });
  });
});
