/** LICIGOV-FAST MINUTA ASSISTIDA 01 — linhas do quadro de fontes da Pesquisa de Preços: só o registrado entra, divergência aparece e nada é presumido. */
import { describe, expect, it } from "vitest";
import { buildPriceSources, describePriceSourceGaps, type SourceContractItem, type SourceItem, type SourceQuote } from "../../domain/priceResearchSources";
import { PESQUISA_PRECOS_PROPOSAL_POLICY } from "../../domain/documentProposalPolicies/pesquisaPrecos";

const quote = (id: string, over: Partial<SourceQuote> = {}): SourceQuote => ({
  id, researchId: "r1", description: "Papel A4", unit: "resma", quantity: 120, supplier: `Fornecedor ${id}`, source: "colar", valueCents: 2000, observations: "", provenance: "declarada", ...over,
});
const item = (over: Partial<SourceItem> = {}): SourceItem => ({ id: "i1", description: "Papel A4", unit: "resma", quantity: 120, status: "aprovado", sourceState: "current", suppliers: [], ...over });
const contract = (over: Partial<SourceContractItem> = {}): SourceContractItem => ({ description: "Papel A4", unit: "resma", plannedQuantity: 120, intelligentItemIds: ["i1"], ...over });
const build = (p: Partial<Parameters<typeof buildPriceSources>[0]>) => buildPriceSources({ quotes: [], items: [], contractItems: [], researches: [{ researchId: "r1", document: null }], ...p });

describe("quadro de fontes da Pesquisa de Preços", () => {
  it("leva fornecedor, data registrada, preço e arquivo importado; inciso e situação nunca são presumidos", () => {
    const checksum = "0123456789abcdef".repeat(4);
    const r = build({ quotes: [quote("a", { observations: "Marca: X | Data: 10/12/2026" })], researches: [{ researchId: "r1", document: { fileName: "cotacoes.xlsx", checksum } }] });
    expect(r.rows).toEqual([{ numero: "1", item: "Papel A4", fonte: "Fornecedor a", dataAcesso: "10/12/2026", precoUnitario: 2000, documentoSuporte: "cotacoes.xlsx (arquivo importado; SHA-256 0123456789ab)" }]);
  });

  it("exclui e conta fictícia, sem origem comprovada e de item rejeitado; suspeita entra com aviso", () => {
    const r = build({
      quotes: [quote("a", { provenance: "ficticia" }), quote("b", { researchId: "outra" }), quote("c", { unit: "caixa", quantity: 12 }), quote("d", { provenance: "suspeita" })],
      items: [item(), item({ id: "i2", unit: "caixa", quantity: 12, status: "rejeitado" })],
    });
    expect(r.rows.map((x) => x.fonte)).toEqual(["Fornecedor d (possível dado demonstrativo; confira a fonte)"]);
    expect(r.excluded).toEqual({ ficticia: 1, sem_origem: 1, item_rejeitado: 1 });
    expect(describePriceSourceGaps(r)).toBe("1 declarada(s) fictícia(s) não entraram; 1 de item rejeitado não entraram; 1 sem origem comprovada não entraram");
  });

  it("mostra a divergência de unidade e de quantidade na linha, sem converter preço", () => {
    const quotes = [quote("a"), quote("b", { unit: "caixa", quantity: 12, valueCents: 21000 }), quote("c", { quantity: 100 })];
    const r = build({ quotes, items: [item()], contractItems: [contract()] });
    expect(r.rows.map((x) => [x.item, x.precoUnitario])).toEqual([
      ["Papel A4 (cotado em caixa; item da contratação em resma)", 21000], ["Papel A4 (cotado para 100; previsto 120)", 2000], ["Papel A4", 2000],
    ]);
    // Sem item da contratação ainda: as variantes se distinguem entre si.
    expect(build({ quotes }).rows.map((x) => x.item)).toEqual(["Papel A4 (caixa, quantidade 12)", "Papel A4 (resma, quantidade 100)", "Papel A4 (resma, quantidade 120)"]);
  });

  it("preço alterado depois da revisão do item espera confirmação; o inalterado permanece", () => {
    const suppliers = [{ name: "Fornecedor a", value: 20, quoteId: "a" }, { name: "Fornecedor b", value: 20, quoteId: "b" }];
    const r = build({ quotes: [quote("a", { valueCents: 9900 }), quote("b")], items: [item({ sourceState: "source_changed", suppliers })] });
    expect(r.rows.map((x) => x.precoUnitario)).toEqual([undefined, 2000]);
    expect(r.awaitingReview).toBe(1);
  });

  it("conta itens com menos de três preços sem somar unidade diferente, cotação sem preço ou preço à espera de revisão", () => {
    const three = [quote("a"), quote("b"), quote("c")];
    expect(build({ quotes: three, items: [item()], contractItems: [contract()] }).fewerThanThree).toEqual([]);
    for (const over of [{ unit: "caixa" }, { valueCents: 0 }] as const)
      expect(build({ quotes: [three[0], three[1], quote("c", over)], items: [item()], contractItems: [contract()] }).fewerThanThree).toEqual(["Papel A4"]);
    expect(build({ quotes: three.slice(0, 2) }).fewerThanThree).toEqual(["Papel A4 (resma)"]);
    expect(build({ quotes: three, contractItems: [contract(), contract({ description: "Caneta", intelligentItemIds: [] })] }).fewerThanThree).toEqual(["Caneta"]);
  });

  it("a ordem segue os itens da contratação e não depende da ordem do banco", () => {
    const quotes = [quote("a", { description: "Caneta", unit: "un", quantity: 300 }), quote("b"), quote("c")];
    const contractItems = [contract(), contract({ description: "Caneta", unit: "un", plannedQuantity: 300, intelligentItemIds: [] })];
    const rows = build({ quotes, contractItems }).rows;
    expect(rows.map((x) => x.fonte)).toEqual(["Fornecedor b", "Fornecedor c", "Fornecedor a"]);
    expect(build({ quotes: [...quotes].reverse(), contractItems }).rows).toEqual(rows);
  });
});

describe("política das propostas assistidas da Pesquisa", () => {
  it("preço, fonte, método, período, fornecedores e decisões ficam com a pessoa", () => {
    const proposable = Object.entries(PESQUISA_PRECOS_PROPOSAL_POLICY).filter(([, p]) => p.mode !== "human").map(([name]) => name).sort();
    expect(proposable).toEqual(["pesquisaPrecos.analiseEscalaLocal", "processo.quadroItensContratacao", "processo.secretariaRequisitante"]);
    // Quadro de itens da pesquisa: trecho com preço não serve de fonte.
    const cue = PESQUISA_PRECOS_PROPOSAL_POLICY["processo.quadroItensContratacao"].cue!;
    expect(cue.test("Solicitamos 120 resmas de papel A4.")).toBe(true);
    expect(cue.test("120 resmas de papel A4 a R$ 25,00 cada.")).toBe(false);
  });
});
