/**
 * PP-STRUCTURED-CAPTURE-01 — lógica pura dos quadros da Pesquisa de Preços (regras compartilhadas tela/servidor e escrita da captura).
 * Fixtures sintéticas; nenhuma revisão humana ou ato de órgão é simulado.
 */
import { describe, it, expect } from "vitest";
import { canonicalizeIncisos, ART23_PARAMETROS, PP_QUADRO_FONTES, PP_QUADRO_PARAMETROS, ppTableProblems } from "../../../shared/ppTableRules";
import { blockingFieldWrites, reaisTextToCents, rowToEditable, tableProblems, type BlockingField } from "../../../client/src/lib/directInstructionComposition";

const params = (over: Array<Record<string, unknown>> = []) => ART23_PARAMETROS.map((p, i) => ({ inciso: p.inciso, parametro: p.parametro, utilizado: i === 3, ...(i === 3 ? {} : { motivoNaoUso: "motivo" }), ...(over[i] ?? {}) }));

describe("ppTableProblems — quadro de parâmetros (art. 23, § 1º)", () => {
  it("coerente: 5 incisos, 'Não' com motivo, ao menos um 'Sim'", () => expect(ppTableProblems(PP_QUADRO_PARAMETROS, params())).toEqual([]));
  it("recusa linhas faltantes, inciso repetido/inválido, 'Não' sem motivo e nenhum 'Sim'", () => {
    expect(ppTableProblems(PP_QUADRO_PARAMETROS, params().slice(0, 4)).join(" ")).toMatch(/exatamente 5 linhas/);
    expect(ppTableProblems(PP_QUADRO_PARAMETROS, params([{ inciso: "II" }])).join(" ")).toMatch(/mais de uma vez/);
    expect(ppTableProblems(PP_QUADRO_PARAMETROS, params([{ inciso: "IX" }])).join(" ")).toMatch(/inválido/);
    expect(ppTableProblems(PP_QUADRO_PARAMETROS, params([{ motivoNaoUso: "" }])).join(" ")).toMatch(/motivo do não uso/);
    expect(ppTableProblems(PP_QUADRO_PARAMETROS, params().map((r) => ({ ...r, utilizado: false, motivoNaoUso: "x" }))).join(" ")).toMatch(/Ao menos um/);
  });
});

describe("ppTableProblems — quadro de fontes", () => {
  const fonte = (n: number, over: Record<string, unknown> = {}) => ({ numero: String(n), inciso: "IV", precoUnitario: 100, ...over });
  it("coerente", () => expect(ppTableProblems(PP_QUADRO_FONTES, [fonte(1), fonte(2)])).toEqual([]));
  it("recusa número repetido, inciso inválido e preço negativo; aceita 'inciso IV'", () => {
    expect(ppTableProblems(PP_QUADRO_FONTES, [fonte(1), fonte(1)]).join(" ")).toMatch(/mais de uma vez/);
    expect(ppTableProblems(PP_QUADRO_FONTES, [fonte(1, { inciso: "X" })]).join(" ")).toMatch(/inválido/);
    expect(ppTableProblems(PP_QUADRO_FONTES, [fonte(1, { precoUnitario: -1 })]).join(" ")).toMatch(/negativo/);
    expect(ppTableProblems(PP_QUADRO_FONTES, [fonte(1, { inciso: "Inciso iv" })])).toEqual([]);
  });
  it("variável sem regra ⇒ sem problemas", () => expect(ppTableProblems("etp.mapaRiscos", [])).toEqual([]));
});

const FONTES: BlockingField = {
  name: PP_QUADRO_FONTES, source: "PROCESS", path: "pesquisaPrecos.quadroFontes", label: "Fontes", type: "table",
  columns: [
    { key: "numero", type: "string", label: "Nº", required: true }, { key: "fonte", type: "text", label: "Fonte", required: true },
    { key: "precoUnitario", type: "money", label: "Preço unitário (R$)", required: false },
  ],
};
const LISTA: BlockingField = { name: "pesquisaPrecos.insumosSemReferencia", source: "PROCESS", path: "pesquisaPrecos.insumosSemReferencia", label: "Insumos", type: "list", itemType: "string" };

describe("captura de quadro e lista na tela (lógica pura)", () => {
  it("reais digitados → centavos; inválido ⇒ null", () => {
    expect(reaisTextToCents("1.234,56")).toBe(123456); expect(reaisTextToCents("R$ 25,5")).toBe(2550); expect(reaisTextToCents("10")).toBe(1000);
    expect(reaisTextToCents("abc")).toBeNull(); expect(reaisTextToCents("")).toBeNull(); expect(reaisTextToCents("1,234")).toBeNull();
  });
  it("sugestão em centavos reabre em reais e volta igual (sem perda)", () => {
    const row = rowToEditable(FONTES.columns!, { numero: "1", fonte: "Fornecedor X", precoUnitario: 2550 });
    expect(row.precoUnitario).toBe("25,50");
    const w = blockingFieldWrites([FONTES], { [FONTES.name]: JSON.stringify([row]) }, {});
    expect(w[0].fields[FONTES.path]).toEqual([{ numero: "1", fonte: "Fornecedor X", precoUnitario: 2550 }]);
  });
  it("quadro incompleto não é gravado e é explicado; linha em branco é descartada; valores já registrados da fonte seguem junto", () => {
    const incompleto = JSON.stringify([{ numero: "1", fonte: "", precoUnitario: "" }]);
    expect(tableProblems(FONTES, incompleto).join(" ")).toMatch(/Linha 1: preencha "Fonte"/);
    expect(blockingFieldWrites([FONTES], { [FONTES.name]: incompleto }, {})).toEqual([]);
    const comBranco = JSON.stringify([{ numero: "1", fonte: "A", precoUnitario: "" }, { numero: "", fonte: "", precoUnitario: "" }]);
    const w = blockingFieldWrites([FONTES], { [FONTES.name]: comBranco }, { PROCESS: { "outro.campo": "preservado" } });
    expect(w[0].fields).toEqual({ "outro.campo": "preservado", [FONTES.path]: [{ numero: "1", fonte: "A" }] });
    expect(tableProblems(FONTES, JSON.stringify([{ numero: "1", fonte: "A", precoUnitario: "abc" }])).join(" ")).toMatch(/valor em reais válido/);
  });
  it("lista: um item por linha, vazios descartados; sem texto não grava", () => {
    expect(blockingFieldWrites([LISTA], { [LISTA.name]: " A \n\n B " }, {})[0].fields[LISTA.path]).toEqual(["A", "B"]);
    expect(blockingFieldWrites([LISTA], { [LISTA.name]: "  \n " }, {})).toEqual([]);
  });
});

describe("inciso canônico", () => {
  it("grava I–V mesmo se digitado 'inciso iv' ou 'IV.'; valor inválido e outras variáveis intactos", () => {
    expect(canonicalizeIncisos(PP_QUADRO_FONTES, [{ inciso: "inciso iv" }, { inciso: "IV." }, { inciso: "X" }, {}]).map((r) => r.inciso)).toEqual(["IV", "IV", "X", undefined]);
    expect(canonicalizeIncisos("etp.mapaRiscos", [{ inciso: "iv" }])[0].inciso).toBe("iv");
  });
});
