/** LICIGOV-FAST MINUTA ASSISTIDA 01 — linhas do quadro de fontes da Pesquisa de Preços: só o registrado entra, divergência aparece e nada é presumido. */
import { describe, expect, it } from "vitest";
import { buildPriceSources, describePriceSourceGaps, type SourceContractItem, type SourceItem, type SourceQuote } from "../../domain/priceResearchSources";
import { PESQUISA_PRECOS_PROPOSAL_POLICY } from "../../domain/documentProposalPolicies/pesquisaPrecos";

const quote = (id: string, over: Partial<SourceQuote> = {}): SourceQuote => ({
  id, researchId: "r1", description: "Papel A4", unit: "resma", quantity: 120, supplier: `Fornecedor ${id}`, source: "colar", valueCents: 2000, observations: "", provenance: "declarada", ...over,
});
const item = (over: Partial<SourceItem> = {}): SourceItem => ({ id: "i1", description: "Papel A4", unit: "resma", quantity: 120, status: "aprovado", sourceState: "current", suppliers: [], ...over });
const contract = (over: Partial<SourceContractItem> = {}): SourceContractItem => ({ description: "Papel A4", unit: "resma", plannedQuantity: 120, intelligentItemIds: ["i1"], ...over });
const REVIEWED = [{ name: "Fornecedor a", value: 20, quoteId: "a" }, { name: "Fornecedor b", value: 20, quoteId: "b" }];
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
    const r = build({ quotes: [quote("a", { valueCents: 9900 }), quote("b")], items: [item({ sourceState: "source_changed", suppliers: REVIEWED })] });
    expect(r.rows.map((x) => x.precoUnitario)).toEqual([undefined, 2000]);
    expect(r.awaitingReview).toBe(1);
  });

  it("vínculo segue o que o item conhece: cotação pendente, id reaproveitado na correção e identidade ambígua não passam por conferidos", () => {
    const pendingSuppliers = [{ name: "Fornecedor a", value: 20, quoteId: "a" }];
    // Item do DFD já decidido, sem quantidade, que recebeu a cotação só como pendente.
    const derived = item({ quantity: 0, sourceState: "source_changed", pendingSuppliers });
    expect(build({ quotes: [quote("a")], items: [derived] })).toMatchObject({ awaitingReview: 1, fewerThanThree: ["Papel A4 (resma)"] });
    expect(build({ quotes: [quote("a")], items: [{ ...derived, status: "rejeitado" }] }).excluded.item_rejeitado).toBe(1);
    // Reimportação com outra quantidade, preço ou fornecedor: mesmo id, item antigo ainda "atual"; a ordem dos itens não muda o resultado.
    const old = item({ suppliers: REVIEWED }), fresh = item({ id: "i0", quantity: 100, status: "pendente", suppliers: [{ name: "Fornecedor a", value: 30, quoteId: "a" }] });
    for (const items of [[old, fresh], [fresh, old]]) expect(build({ quotes: [quote("a", { quantity: 100, valueCents: 3000 })], items })).toMatchObject({ awaitingReview: 0, rows: [{ precoUnitario: 3000 }] });
    expect(build({ quotes: [quote("a", { supplier: "Outro" })], items: [item({ sourceState: "source_changed", suppliers: REVIEWED })] }).awaitingReview).toBe(1);
    expect(build({ quotes: [quote("a", { quantity: 100, valueCents: 3000 })], items: [{ ...old, status: "rejeitado" }] })).toMatchObject({ awaitingReview: 1, excluded: { item_rejeitado: 0 } });
    expect(build({ quotes: [quote("a")], items: [item({ quantity: 7, sourceState: "review_required" })] }).awaitingReview).toBe(1);
  });

  it("cotação sem fornecedor informado conserva o vínculo com o item revisado ou à espera de confirmação", () => {
    const unnamed = [{ name: "Fornecedor não identificado", value: 20, quoteId: "a" }], quotes = [quote("a", { supplier: "" })];
    expect(build({ quotes, items: [item({ suppliers: unnamed })] })).toMatchObject({ awaitingReview: 0, rows: [{ precoUnitario: 2000 }] });
    const derived = item({ quantity: 0, sourceState: "source_changed", pendingSuppliers: unnamed });
    expect(build({ quotes, items: [derived] }).awaitingReview).toBe(1);
    expect(build({ quotes, items: [{ ...derived, status: "rejeitado" }] }).excluded.item_rejeitado).toBe(1);
  });

  it("data com hora e data de cotação promovida de arquivo são aproveitadas", () => {
    const date = (observations: string) => build({ quotes: [quote("a", { observations })] }).rows[0].dataAcesso;
    expect(date("Data: 10/12/2026 — origem: ingestão sessão 9, item 3, correção rev 1")).toBe("10/12/2026");
    expect(date("Marca: X | Data: 10/12/2026 14:30")).toBe("10/12/2026 14:30");
    expect(date("Prazo de entrega: 10/12/2026")).toBeUndefined();
  });

  it("unidade em conflito não gera divergência falsa e item repetido em outro lote não aparece como sem preços", () => {
    const three = [quote("a"), quote("b"), quote("c")];
    const r = build({ quotes: three, contractItems: [contract({ unit: null, intelligentItemIds: [] }), contract({ intelligentItemIds: [] })] });
    expect(r.rows.map((x) => x.item)).toEqual(["Papel A4", "Papel A4", "Papel A4"]);
    expect(r.fewerThanThree).toEqual([]);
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
    for (const priced of ["120 resmas de papel A4 a R$ 25,00 cada.", "120 resmas a 25,00 cada", "120 resmas a 25 reais"]) expect(cue.test(priced)).toBe(false);
    // O modo técnico é o que descarta preço, mercado e consulta no contrato comum.
    expect(PESQUISA_PRECOS_PROPOSAL_POLICY["pesquisaPrecos.analiseEscalaLocal"].mode).toBe("technical");
  });
});
