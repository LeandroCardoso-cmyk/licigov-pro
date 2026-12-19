import { describe, it, expect } from "vitest";
import {
  analyzeItemSpecification, intelligentItemIdForProcurementItem, reviewImprovedDescription, specificationSuggestions,
} from "../../domain/contractItemIntelligence";
import { intelligentItemIdForKey, intelligentItemLogicalKey } from "../../domain/priceQuoteConsolidation";
import { matchCandidates } from "../../domain/procurementItems";

describe("PROMPT 11 / INT-001 — identidade do Item Inteligente derivado", () => {
  it("determinística por tenant + processo + item; nunca colide com o id v2 da chave lógica", () => {
    const a = intelligentItemIdForProcurementItem(1, "p1", "abc");
    expect(a).toMatch(/^[0-9a-f]{20}$/);
    expect(intelligentItemIdForProcurementItem(1, "p1", "abc")).toBe(a);
    expect(intelligentItemIdForProcurementItem(2, "p1", "abc")).not.toBe(a);
    expect(intelligentItemIdForProcurementItem(1, "p2", "abc")).not.toBe(a);
    expect(a).not.toBe(intelligentItemIdForKey(1, "p1", intelligentItemLogicalKey({ description: "abc", unit: "UN", quantity: null })));
  });
});

describe("PROMPT 11 / INT-001 — análise técnica da especificação (sem preço, sem IA)", () => {
  it("descrição completa de papel ⇒ adequada; 'Papel A4' ⇒ lacunas objetivas e requisitos SUGERIDOS", () => {
    expect(analyzeItemSpecification({ description: "Papel A4 75 g/m², branco, resma com 500 folhas", unit: "Resma" }).completeness).toBe("adequada");
    const a = analyzeItemSpecification({ description: "Papel A4", unit: "UN" });
    expect(a.category).toBe("Papel para impressão");
    expect(a.completeness).toBe("insuficiente");
    expect(a.findings.map((f) => f.message).join(" ")).toMatch(/gramatura/);
    expect(a.findings.some((f) => f.kind === "unit")).toBe(true);
    expect(a.nature).toBe("recomendacao_tecnica");
    // Sugestões são recomendações a confirmar — nunca valor decidido.
    expect(a.suggestedRequirements.join(" ")).toMatch(/confirmar/);
  });

  it("indícios de restrição e termos subjetivos são apontados (art. 41, I; art. 40, § 1º)", () => {
    const a = analyzeItemSpecification({ description: "Toner original marca HP de boa qualidade", unit: "UN" });
    const kinds = a.findings.map((f) => f.kind);
    expect(kinds).toContain("possible_restriction");
    expect(kinds).toContain("vague_term");
    expect(a.findings.find((f) => /marca/.test(f.message))?.severity).toBe("alta");
    expect(analyzeItemSpecification({ description: "Toner marca HP ou equivalente, rendimento 1.600 páginas, compatível com impressora modelo X", unit: "UN" })
      .findings.some((f) => /marca sem/.test(f.message))).toBe(false);
  });

  it("objeto fora das categorias: exige ao menos uma característica mensurável; serviço/objeto genérico sem número é apontado", () => {
    expect(analyzeItemSpecification({ description: "Serviço de manutenção", unit: "SV" }).findings.some((f) => f.kind === "missing_attribute" || f.kind === "too_short")).toBe(true);
    expect(specificationSuggestions(analyzeItemSpecification({ description: "Grampeador", unit: "UN" })).at(-1)).toMatch(/competitividade/);
  });

  it("guarda da proposta da IA: números novos, marca e exclusividade viram ALERTA para a pessoa", () => {
    const alerts = reviewImprovedDescription("Papel A4", "Papel A4, 75 g/m², marca X exclusiva, [definir: embalagem]");
    expect(alerts.join(" ")).toMatch(/75/);
    expect(alerts.join(" ")).toMatch(/marca/);
    expect(alerts.join(" ")).toMatch(/exclusividade/);
    expect(alerts.join(" ")).toMatch(/campos a definir/);
    expect(reviewImprovedDescription("Papel A4 75 g/m²", "PAPEL A4, gramatura 75 g/m²")).toEqual([]);
  });
});

describe("PROMPT 11 / INT-001 — candidato da Pesquisa com o MESMO Item Inteligente já vinculado ⇒ 'linked' (sem duplicidade)", () => {
  it("chave estrutural mudou, mas o sourceId (Item Inteligente) é o mesmo ⇒ vinculado ao item ativo", () => {
    const src = {
      sourceType: "price_research" as const, sourceId: "ii-1", sourceItemKey: "nova-chave", sourceDigest: "d", description: "Caneta", unit: "UN",
      sourceQuantity: 120, sourceLotCode: null, fingerprint: "fp", blocked: false,
    };
    const [c] = matchCandidates([src], [{ id: "pi-1", fingerprint: "fp", status: "active", lotId: null }],
      [{ itemId: "pi-1", sourceType: "price_research", sourceId: "ii-1", sourceItemKey: "chave-antiga" }], []);
    expect(c.match).toMatchObject({ status: "linked", canonicalItemId: "pi-1" });
    // Item vinculado RETIRADO ⇒ não é vínculo ativo (não reaproveita silenciosamente).
    const [w] = matchCandidates([src], [{ id: "pi-1", fingerprint: "fp", status: "withdrawn", lotId: null }],
      [{ itemId: "pi-1", sourceType: "price_research", sourceId: "ii-1", sourceItemKey: "chave-antiga" }], []);
    expect(w.match.status).not.toBe("linked");
  });
});
