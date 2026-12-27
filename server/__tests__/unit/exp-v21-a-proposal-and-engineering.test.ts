/** Central de Julgamento (A3 e A4) — proposta, planilha, BDI e cronograma. Valores inventados. */
import { describe, expect, it } from "vitest";
import { compareProposal, readItemTable, readPastedTable } from "../../domain/bidJudgment/proposal";
import { analyzeEngineering, computeBdi, type EngineeringInput } from "../../domain/bidJudgment/engineering";
import type { PriceItem, Proposal } from "../../domain/bidJudgment/types";
import { settings } from "../helpers/exp-v21-a-fixtures";

const item = (x: Partial<PriceItem> = {}): PriceItem => ({ number: "1", lot: "Lote 1", description: "Cadeira giratória", unit: "UN", quantity: "10", unitCents: 10_000, totalCents: 100_000, brand: "Marca A", model: "X1", ...x });
const proposal = (items: PriceItem[] = [item()], x: Partial<Proposal> = {}): Proposal => ({ items, terms: { processNumber: "", deliveryDays: null, warrantyMonths: null, validityDays: null, packaging: "" }, declaredTotalCents: null, lotTotals: [], origin: "digitado", sourceDocumentId: "", notes: [], ...x });
const compare = (x: Partial<Parameters<typeof compareProposal>[0]>) => compareProposal({ reference: proposal([item({ brand: "", model: "" })]), initial: proposal(), adjusted: null, finalBidCents: null, settings: settings(), ...x });
const fields = (c: ReturnType<typeof compareProposal>, s = "divergencia") => c.points.filter((p) => p.severity === s).map((p) => p.field);

describe("proposta (EV-06, EV-07, EV-08)", () => {
  it("igual à referência: nenhum apontamento, e nada é dado como aceitável", () => { const c = compare({}); expect(c.points).toEqual([]); expect(JSON.stringify(c)).not.toMatch(/aceit/i); });
  it("marca ou modelo trocado na ajustada é divergência", () => { expect(fields(compare({ adjusted: proposal([item({ brand: "Marca B", model: "X2" })]) }))).toEqual(["Marca", "Modelo"]); });
  it("número do certame, embalagem, prazo, garantia e validade", () => {
    const t = (n: string, d: number, g: number, v: number, e: string) => ({ terms: { processNumber: n, deliveryDays: d, warrantyMonths: g, validityDays: v, packaging: e } });
    const c = compare({ reference: proposal([item()], t("", 15, 12, 60, "caixa com 10")), initial: proposal([item()], t("Pregão 91/2027", 30, 6, 30, "caixa com 12")) });
    expect(fields(c)).toEqual(["Número do certame", "Prazo de entrega", "Garantia", "Validade da proposta"]); expect(fields(c, "conferir")).toEqual(["Embalagem"]);
    expect(fields(compare({ initial: proposal([item()], t("Pregão nº 090/2027", 1, 1, 1, "")) }))).toEqual([]);
  });
  it("um centavo é arredondamento; subtotal e total errados são divergência", () => {
    const one = compare({ initial: proposal([item({ quantity: "3", unitCents: 3333, totalCents: 10_000 })]), reference: null });
    expect(one.points).toMatchObject([{ field: "Total do item", severity: "informacao" }]);
    const c = compare({ initial: proposal([item()], { lotTotals: [{ lot: "Lote 1", totalCents: 90_000 }], declaredTotalCents: 120_000 }) }); expect(fields(c)).toEqual(["Subtotal", "Total geral"]);
  });
  it("quantidade fracionada sem ponto flutuante", () => { expect(compare({ reference: null, initial: proposal([item({ quantity: "1.005", unitCents: 100_000, totalCents: 100_500 })]) }).points).toEqual([]); });
  it("ajustada acima do lance, unitário que subiu, item sumido e unidade diferente", () => {
    const two = [item(), item({ number: "2" })];
    const c = compare({ reference: proposal(two.map((i) => ({ ...i, unit: i.number === "2" ? "CX" : i.unit }))), initial: proposal(two), adjusted: proposal([item({ unitCents: 11_000, totalCents: 110_000 })]), finalBidCents: 100_000 });
    expect(fields(c)).toEqual(["Preço unitário", "Item", "Unidade", "Lance final"]);
    expect(fields(compare({ reference: proposal([item({ unit: "CX" })]) }))).toEqual(["Unidade"]);
    expect(fields(compare({ reference: proposal([item({ unit: "unidade" })]) }))).toEqual([]);
  });
  it("o mesmo número de item em lotes diferentes não se mistura", () => {
    const c = compare({ reference: proposal([item(), item({ lot: "Lote 2", unitCents: 5000, totalCents: 50_000 })]), initial: proposal([item(), item({ lot: "2", unitCents: 5000, totalCents: 50_000 })]) }); expect(c.points).toEqual([]); expect(c.rows).toHaveLength(2);
  });
});

describe("leitura de tabela", () => {
  const rows = [["PLANILHA"], ["Lote 1"], ["Item", "Descrição", "Unid.", "Qtd", "Marca", "Valor Unitário", "Valor Total"], [1, "Mesa", "UN", 2, "Z", 150.5, 301], ["", "", "", "", "", "Subtotal", 301], ["Lote 2", "", "", "", "", "", ""], [1, "Armário", "UN", "3", "Y", "R$ 1.234,56", "3.703,68"], ["Total geral", "", "", "", "", "", 4004.68]];
  it("reconhece cabeçalho, lotes, subtotais e números nativos ou em texto", () => {
    const t = readItemTable(rows); expect(t.declaredTotalCents).toBe(400_468);
    expect(t.items.map((i) => [i.lot, i.number, i.quantity, i.unitCents, i.totalCents, i.brand])).toEqual([["", "1", "2", 15_050, 30_100, "Z"], ["Lote 2", "1", "3", 123_456, 370_368, "Y"]]);
  });
  it("sem cabeçalho, não adivinha", () => { expect(readItemTable([["1", "Mesa", "10,00"]])).toMatchObject({ items: [], notes: [expect.stringContaining("cabeçalho")] }); });
  it("texto colado", () => { expect(readPastedTable("Item;Descrição;Qtd;Preço unitário\n1;Mesa;2;10,00").items[0]).toMatchObject({ quantity: "2", unitCents: 1000 }); });
});

const eng = (x: Partial<EngineeringInput> = {}): EngineeringInput => ({
  lines: [{ code: "1", description: "Serviços", unit: "", quantity: null, costCents: null, priceCents: null, totalCents: 250_000, isGroup: true },
    { code: "1.1", description: "Escavação", unit: "m3", quantity: "10", costCents: 8000, priceCents: 10_000, totalCents: 100_000, isGroup: false }, { code: "1.2", description: "Base", unit: "m2", quantity: "10", costCents: 12_000, priceCents: 15_000, totalCents: 150_000, isGroup: false }],
  declaredTotalCents: 250_000, bdiPercent: "25", bdiParts: null, chargesHourPercent: null, chargesMonthPercent: null, schedule: null, priceBase: "", taxRegime: "", ...x,
});
const analyze = (p: EngineeringInput, reference: EngineeringInput | null = eng(), s = {}) => analyzeEngineering({ proposal: p, reference, settings: settings(s), alertPp: "5" });
const line = (k: number, x: object): EngineeringInput["lines"] => eng().lines.map((l, i) => (i === k ? { ...l, ...x } : l));

describe("planilha e BDI (EV-08)", () => {
  it("planilha que fecha não gera apontamento", () => { expect(analyze(eng()).points).toEqual([]); });
  it("subtotal e total que não fecham", () => { expect(analyze(eng({ lines: line(0, { totalCents: 240_000 }), declaredTotalCents: 260_000 })).points.map((p) => [p.area, p.severity])).toEqual([["Planilha", "divergencia"], ["Planilha", "divergencia"]]); });
  it("BDI aplicado duas vezes, no preço ou no total", () => {
    expect(analyze(eng({ declaredTotalCents: 312_500 })).points[0]).toMatchObject({ area: "BDI", severity: "divergencia" });
    const p = analyze(eng({ lines: [eng().lines[1]].map((l) => ({ ...l, priceCents: 12_500, totalCents: 125_000 })), declaredTotalCents: 125_000 }), null).points; expect(p.find((x) => x.area === "BDI")!.message).toContain("duas vezes");
  });
  it("fórmula de BDI: conta manual, tributo de 100% e situação 'a conferir'", () => {
    // (1 + 0,04 + 0,008 + 0,0127) × 1,0123 × 1,074 ÷ (1 − 0,0565) − 1 = 22,2256...%
    const parts = { ac: "4", s: "0.4", r: "1.27", g: "0.4", df: "1.23", l: "7.4", t: "5.65" }, expected = ((1 + 0.04 + 0.008 + 0.0127) * 1.0123 * 1.074 / (1 - 0.0565) - 1) * 100;
    expect(computeBdi(parts)).toBe(expected.toFixed(2)); expect(computeBdi({ ...parts, t: "100" })).toBeNull();
    expect(analyze(eng({ bdiParts: parts }))).toMatchObject({ bdi: { status: "a_conferir" }, points: [{ area: "BDI", severity: "conferir" }] });
  });
  it("75% e 85% só em obra ou serviço de engenharia, como indício e nunca como conclusão", () => {
    const low = eng({ lines: line(1, { priceCents: 1000, totalCents: 10_000 }).map((l) => (l.isGroup ? { ...l, totalCents: 160_000 } : l)), declaredTotalCents: 160_000, bdiPercent: null });
    expect(analyze(low).points.filter((p) => p.basis.includes("art. 59"))).toEqual([]);
    const p = analyze(low, eng(), { engineeringWork: true }).points.filter((x) => x.basis.includes("art. 59")); expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({ severity: "risco" }); expect(p[0].message).toContain("diligência"); expect(p[1].message).toContain("R$ 900,00");
    const exact = eng({ lines: line(1, { priceCents: 3750, totalCents: 37_500 }).map((l) => (l.isGroup ? { ...l, totalCents: 187_500 } : l)), declaredTotalCents: 187_500 });
    expect(analyze(exact, eng(), { engineeringWork: true }).points.some((x) => x.message.includes("abaixo de 75%"))).toBe(false);
  });
  it("item acima do orçamento compensado por outros abaixo é risco para o responsável técnico", () => {
    const a = analyze(eng({ lines: line(1, { priceCents: 12_000, totalCents: 120_000 }).map((l) => (l.code === "1.2" ? { ...l, priceCents: 12_000, totalCents: 120_000 } : l.isGroup ? { ...l, totalCents: 240_000 } : l)), declaredTotalCents: 240_000, bdiPercent: null }));
    expect(a.points.find((p) => p.area === "Orçamento")).toMatchObject({ severity: "risco" }); expect(a.recommendation).toContain("responsável técnico"); expect(JSON.stringify(a)).not.toMatch(/fraude|inexequível/i);
  });
});

describe("cronograma (EV-09)", () => {
  const sched = (v: number[]) => ({ rows: [{ name: "Obra", values: v }] });
  it("4,77% no orçamento contra 10,87% na proposta: +6,10 p.p.", () => {
    const a = analyze(eng({ schedule: sched([27_175, 222_825]) }), eng({ schedule: sched([11_925, 238_075]) }));
    expect(a.curve[0]).toEqual({ period: 1, proposalPercent: "10.87", referencePercent: "4.77", deviationPp: "6.10" }); expect(a.points).toMatchObject([{ area: "Cronograma", severity: "risco" }]);
  });
  it("soma diferente da planilha, soma zero e períodos diferentes não quebram a conta", () => {
    expect(analyze(eng({ schedule: sched([1, 2]) })).points[0]).toMatchObject({ area: "Cronograma", severity: "divergencia" });
    expect(analyze(eng({ schedule: sched([0, 0]) })).points.some((p) => p.message.includes("soma zero"))).toBe(true);
    const a = analyze(eng({ schedule: sched([125_000, 125_000]) }), eng({ schedule: sched([62_500, 62_500, 62_500, 62_500]) })); expect(a.curve.map((c) => c.deviationPp)).toEqual(["0.00", "0.00"]);
  });
});
