/** LG-OVERNIGHT-C3-FAST-DOMAINS-01 — reaproveitamento de dados já registrados: transcrição, contas verificáveis e silêncio diante da ambiguidade. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  addendumFacts, apostilleFacts, contractAssignmentFacts, contractExtinctionFacts, contractFacts, currentContractValue, directContractMinuteFacts, directInstructionFacts, matchRegisteredFacts, parsePlainDuration, reaisToCents,
  type ContractRecords, type DirectInstructionRecords, type PriorInstrument, type RegisteredFact,
} from "../../domain/registeredFacts";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";

const vars = (slug: string): VariableDef2[] => JSON.parse(readFileSync(path.resolve(__dirname, "../../domain/institutionalTemplates/models", slug, "catalog.v2.json"), "utf8")).vars;
const byPath = (facts: readonly RegisteredFact[]) => Object.fromEntries(facts.map((f) => [f.path, f.value]));

const CHOICE = { version: 2, contractorName: "Fornecedora Sintética Ltda", contractorDocument: "11.222.333/0001-81", selectedProposalId: "p1", reason: "Menor preço entre as propostas aptas." };
const PROPOSALS = [{ id: "p1", supplierName: "Fornecedora Sintética Ltda", supplierDocument: "11222333000181", proposalValue: 1100.5 }, { id: "p2", supplierName: "Outra Ltda", supplierDocument: "", proposalValue: 900 }];
const direct = (o: Partial<DirectInstructionRecords> = {}): DirectInstructionRecords => ({
  procurementType: "dispensa", legalBasis: "art. 75, II", choice: CHOICE, proposals: PROPOSALS, price: { justification: "Compatível com a pesquisa.", referenceValue: 1000 }, etpEmitted: false, ...o,
});

describe("Contratação Direta — instrução", () => {
  it("dispensa: transcreve enquadramento, contratado, proposta escolhida e preço; valor em centavos", () => {
    expect(byPath(directInstructionFacts(direct()))).toEqual({
      "cd.formaContratacao": "Dispensa de licitação", fundamentoContratacaoDireta: "art. 75, II", "decisoes.hipoteseContratacaoDireta": "dispensa_valor", "cd.incisoDispensaValor": "II",
      "cd.contratadoRazaoSocial": CHOICE.contractorName, "cd.contratadoDocumento": CHOICE.contractorDocument, "cd.razaoEscolhaContratado": CHOICE.reason,
      "cd.valorContratacao": 110050, "decisoes.precoAcimaEstimado": true, "cd.percentualAcimaEstimado": 10.05, "cd.justificativaPreco": "Compatível com a pesquisa.",
    });
  });
  it("inexigibilidade: hipótese e alínea próprias, nunca as da dispensa", () => {
    const f = byPath(directInstructionFacts(direct({ procurementType: "inexigibilidade", legalBasis: "art. 74, III, c" })));
    expect(f["cd.formaContratacao"]).toBe("Inexigibilidade de licitação");
    expect(f["decisoes.hipoteseContratacaoDireta"]).toBe("inexigibilidade_notoria_especializacao");
    expect(f["cd.alineaServicoTecnico"]).toBe("c");
    expect(f["cd.incisoDispensaValor"]).toBeUndefined();
  });
  it("contradição vale para qualquer redação, inclusive dispositivo fora do catálogo; e a origem resumida não a repete", () => {
    for (const [procurementType, legalBasis] of [["dispensa", "Art. 74, III"], ["dispensa", "Art. 74 da Lei 14.133/2021"], ["dispensa", "art. 74, caput"], ["inexigibilidade", "Art. 75, IX"], ["inexigibilidade", "arts. 75, IV, e"]] as const) {
      expect(byPath(directInstructionFacts(direct({ procurementType, legalBasis })))["fundamentoContratacaoDireta"], legalBasis).toBeUndefined();
      expect(byPath(directContractMinuteFacts({ contract: CONTRACT, procurementType, processNumber: "1/2026", legalBasis, ratification: null }))["contrato.origemResumo"], legalBasis).toBeUndefined();
    }
    expect(byPath(directContractMinuteFacts({ contract: CONTRACT, procurementType: "dispensa", processNumber: "1/2026", legalBasis: "Art. 75, II, da Lei nº 14.133/2021", ratification: null }))["contrato.origemResumo"]).toBe("Dispensa de licitação — Processo nº 1/2026, Art. 75, II, da Lei nº 14.133/2021");
  });
  it("fundamento de outro tipo (art. 74 numa dispensa) é contradição: nada dele é transcrito", () => {
    const f = byPath(directInstructionFacts(direct({ legalBasis: "art. 74, I" })));
    expect(f["fundamentoContratacaoDireta"]).toBeUndefined();
    expect(f["decisoes.hipoteseContratacaoDireta"]).toBeUndefined();
    expect(f["cd.formaContratacao"]).toBe("Dispensa de licitação");
  });
  it("sem escolha registrada, nenhum fornecedor, valor ou razão é sugerido — nem o de menor preço", () => {
    const f = byPath(directInstructionFacts(direct({ choice: null })));
    for (const p of ["cd.contratadoRazaoSocial", "cd.contratadoDocumento", "cd.razaoEscolhaContratado", "cd.valorContratacao", "decisoes.precoAcimaEstimado"]) expect(f[p]).toBeUndefined();
  });
  it("contratado sem proposta escolhida ou proposta inexistente ⇒ valor continua a informar", () => {
    expect(byPath(directInstructionFacts(direct({ choice: { ...CHOICE, selectedProposalId: null } })))["cd.valorContratacao"]).toBeUndefined();
    expect(byPath(directInstructionFacts(direct({ choice: { ...CHOICE, selectedProposalId: "x" } })))["cd.valorContratacao"]).toBeUndefined();
  });
  it("valor de referência suspenso ⇒ nenhuma comparação; ETP só é afirmado quando emitido", () => {
    const f = byPath(directInstructionFacts(direct({ price: { justification: "x", referenceValue: null } })));
    expect(f["decisoes.precoAcimaEstimado"]).toBeUndefined();
    expect(f["decisoes.etpElaborado"]).toBeUndefined();
    expect(byPath(directInstructionFacts(direct({ etpEmitted: true })))["decisoes.etpElaborado"]).toBe(true);
  });
});

describe("Confronto com o modelo", () => {
  const V = vars("contratacao-direta");
  const facts = directInstructionFacts(direct());
  it("todos os fatos da dispensa são aceitos pelo catálogo real e saem como sugestão com origem", () => {
    const s = matchRegisteredFacts({ vars: V, facts, current: {} });
    expect(s.map((x) => x.path).sort()).toEqual(facts.map((f) => f.path).sort());
    expect(s.every((x) => x.status === "SUGERIDO" && x.origin && x.label && x.display)).toBe(true);
    expect(s.find((x) => x.path === "cd.valorContratacao")!.display).toContain("1.100,50");
  });
  it("igual ao registrado some; diferente vira divergência com os dois valores", () => {
    const s = matchRegisteredFacts({ vars: V, facts, current: { PROCESS: { "cd.contratadoRazaoSocial": "  Fornecedora  Sintética Ltda ", "cd.valorContratacao": 99900 } } });
    expect(s.some((x) => x.path === "cd.contratadoRazaoSocial")).toBe(false);
    expect(s.find((x) => x.path === "cd.valorContratacao")).toMatchObject({ status: "DIVERGENTE", value: 110050 });
    expect(s.find((x) => x.path === "cd.valorContratacao")!.registeredDisplay).toContain("999,00");
  });
  it("trecho que não se aplica não é sugerido; modelo sem o campo ou valor fora do tipo é descartado", () => {
    const hip = { source: "PROCESS" as const, path: "decisoes.hipoteseContratacaoDireta" };
    const s = matchRegisteredFacts({ vars: V, facts, current: { PROCESS: { [hip.path]: "dispensa_emergencial" } } });
    expect(s.some((x) => x.path === "cd.incisoDispensaValor")).toBe(false);
    const bad: RegisteredFact[] = [{ source: "PROCESS", path: "nao.existe", value: "x", origin: "o", nature: "REGISTRADO" }, { ...hip, value: "opcao_inventada", origin: "o", nature: "REGISTRADO" }];
    expect(matchRegisteredFacts({ vars: V, facts: bad, current: {} })).toEqual([]);
  });
});

const CONTRACT: ContractRecords = { originType: "contratacao_direta", contractNumber: "CT 1/2026", contractor: "Fornecedora Sintética Ltda", value: 1000, term: "12 (doze) meses", manager: "Gestor sintético", inspector: "Fiscal sintético" };
const prior = (o: Partial<PriorInstrument> = {}): PriorInstrument => ({ kind: "aditivo", sequence: 1, subtype: "valor", newValue: 1200, newTerm: "", reference: "TA 1/2026", ...o });

describe("Contrato", () => {
  const DC = { name: "FORNECEDORA SINTÉTICA LTDA.", document: "11.222.333/0001-81", origin: "Razão da escolha" };
  it("CNPJ só do próprio contratado; prazo só quando escrito por inteiro", () => {
    const f = byPath(contractFacts({ contract: CONTRACT, prior: [], directContractor: DC, items: [] }));
    expect(f["contratado.cnpj"]).toBe("11222333000181");
    expect(f["vigencia.prazo"]).toEqual({ amount: 12, unit: "month" });
    expect(byPath(contractFacts({ contract: { ...CONTRACT, contractor: "Terceira Ltda" }, prior: [], directContractor: DC, items: [] }))["contratado.cnpj"]).toBeUndefined();
    expect(byPath(contractFacts({ contract: CONTRACT, prior: [], directContractor: { ...DC, document: "123.456.789-09" }, items: [] }))["contratado.cnpj"]).toBeUndefined();
  });
  it.each([["12 meses", 12, "month"], ["1 ano", 1, "year"], ["180 (cento e oitenta) dias", 180, "day"]])("prazo %s", (t, amount, unit) => expect(parsePlainDuration(t)).toEqual({ amount, unit }));
  it.each(["", "até 31/12/2026", "12 meses — término da vigência em 01/01/2027", "0 meses", "12 meses prorrogáveis"])("prazo ambíguo fica para a pessoa: %s", (t) => expect(parsePlainDuration(t)).toBeUndefined());
  it("“não há” instrumentos só quando o sistema conhece a história do contrato", () => {
    expect(byPath(contractFacts({ contract: CONTRACT, prior: [], directContractor: null, items: [] }))["historico.instrumentosAnteriores"]).toEqual(["não há"]);
    const ext = byPath(contractFacts({ contract: { ...CONTRACT, originType: "externo" }, prior: [], directContractor: null, items: [] }));
    expect(ext["historico.instrumentosAnteriores"]).toBeUndefined();
    expect(ext["historico.valorInicialAtualizado"]).toBeUndefined();
  });
  it("valor vigente vem do último instrumento formalizado; aditivo e apostila de valor juntos ⇒ sem sugestão", () => {
    expect(currentContractValue(CONTRACT, [])!.cents).toBe(100000);
    expect(currentContractValue(CONTRACT, [prior(), prior({ sequence: 2, newValue: 1300 }), prior({ sequence: 3, newValue: 0, subtype: "prazo" })])!.cents).toBe(130000);
    expect(currentContractValue(CONTRACT, [prior(), prior({ kind: "apostilamento", subtype: "reajuste", newValue: 1250 })])).toBeUndefined();
    expect(byPath(contractFacts({ contract: CONTRACT, prior: [prior()], directContractor: null, items: [] }))["historico.valorInicialAtualizado"]).toBeUndefined();
  });
  it("instrumento formalizado sem valor informado não é “sem alteração”: valor vigente e base ficam para a pessoa", () => {
    for (const x of [prior({ newValue: 0 }), prior({ newValue: 0, subtype: "quantitativo" }), prior({ newValue: 0, subtype: "qualitativo" }), prior({ kind: "apostilamento", subtype: "legal", newValue: 0 })]) {
      expect(currentContractValue(CONTRACT, [x])).toBeUndefined();
      const f = byPath(contractFacts({ contract: CONTRACT, prior: [x], directContractor: null, items: [] }));
      expect(f["valorAtual"]).toBeUndefined();
      expect(f["historico.valorInicialAtualizado"]).toBeUndefined();
    }
    expect(currentContractValue(CONTRACT, [prior({ subtype: "prazo", newValue: 0 }), prior({ kind: "apostilamento", subtype: "gestor", newValue: 0 })])!.cents).toBe(100000);
  });
  it("formalização fora da ordem da numeração ⇒ nenhum valor vigente é presumido", () => {
    const [a, b] = [prior({ sequence: 1, newValue: 1300 }), prior({ sequence: 2, newValue: 1200 })];
    expect(currentContractValue(CONTRACT, [{ ...a, formalizedAt: "2026-05-02" }, { ...b, formalizedAt: "2026-05-01" }])).toBeUndefined();
    expect(currentContractValue(CONTRACT, [{ ...a, formalizedAt: "2026-05-01" }, { ...b, formalizedAt: "2026-05-02" }])!.cents).toBe(120000);
  });
  it("itens: descrição, unidade e quantidade da contratação; preço contratado nunca é presumido", () => {
    const items = [{ description: "Notebook", unit: "un", quantity: 3 }, { description: "Mouse", unit: "un", quantity: null }];
    const facts = contractFacts({ contract: CONTRACT, prior: [], directContractor: null, items });
    const s = matchRegisteredFacts({ vars: vars("contrato-aquisicao-bens"), facts, current: {} }).find((x) => x.path === "itensContratados")!;
    expect(s).toMatchObject({ status: "SUGERIDO", incomplete: true, display: "2 linha(s)" });
    expect(JSON.stringify(s.value)).not.toMatch(/valorUnitario|valorTotal/);
    // Linha completada pela pessoa (preço, marca) não é divergência; quantidade diferente é.
    const done = (q: number) => [{ item: "1", descricao: "Notebook", unidade: "un", quantidade: q, valorUnitario: 1, valorTotal: 3 }, { item: "2", descricao: "Mouse", unidade: "un", quantidade: 5, valorUnitario: 1, valorTotal: 5 }];
    const again = (q: number) => matchRegisteredFacts({ vars: vars("contrato-aquisicao-bens"), facts, current: { CONTRACT: { itensContratados: done(q) } } }).find((x) => x.path === "itensContratados");
    expect(again(3)).toBeUndefined();
    expect(again(4)?.status).toBe("DIVERGENTE");
  });
  it("minuta de origem Direta: origem, forma e ato só com ratificação aplicável; designações do contrato", () => {
    const p = { contract: CONTRACT, procurementType: "dispensa", processNumber: "2026/0001", legalBasis: "art. 75, II" };
    const f = byPath(directContractMinuteFacts({ ...p, ratification: { decidedAt: "2026-10-02", basisReference: "Termo 5/2026" } }));
    expect(f["contrato.origemResumo"]).toBe("Dispensa de licitação — Processo nº 2026/0001, art. 75, II, da Lei nº 14.133/2021");
    expect(f["contrato.atoAutorizacaoContratacao"]).toBe("Ratificação da contratação direta — Termo 5/2026, de 02/10/2026");
    expect(f["gestorContrato"]).toBe("Gestor sintético");
    expect(byPath(directContractMinuteFacts({ ...p, ratification: null }))["contrato.atoAutorizacaoContratacao"]).toBeUndefined();
  });
  it("extinção: só o gestor registrado, e nunca o de um apostilamento ainda não formalizado", () => {
    expect(contractExtinctionFacts(CONTRACT, false).map((f) => f.path)).toEqual(["gestorContrato"]);
    expect(contractExtinctionFacts(CONTRACT, true)).toEqual([]);
  });
});

describe("Aditivo e apostilamento", () => {
  const add = (addendum: Partial<Parameters<typeof addendumFacts>[0]["addendum"]>, recorded: Partial<Parameters<typeof addendumFacts>[0]["recorded"]> = {}, p: PriorInstrument[] = []) => byPath(addendumFacts({
    contract: CONTRACT, prior: p, addendum: { sequence: 2, addendumType: "prazo", justification: "Motivo registrado.", newValue: 0, newTerm: "", ...addendum }, recorded: { instrument: {}, contract: {}, ...recorded },
  }));
  it("prazo: liga só a prorrogação, mantém o valor vigente e transcreve a nova vigência e o término", () => {
    const f = add({ newTerm: "Mais 12 meses — término da vigência em 31/12/2027" });
    expect(f).toMatchObject({ "decisoes.aditivoProrrogacaoVigencia": true, "aditivo.valorAtualizadoPosterior": 100000, "aditivo.dataFimNovoPeriodo": "2027-12-31", "aditivo.listaAlteracoes": ["prorrogação de prazo"] });
    expect(f["decisoes.aditivoReflexoFinanceiro"]).toBeUndefined();   // prorrogar também pode gerar despesa: decisão da pessoa
  });
  it("quantitativo: acréscimo ou supressão pelo sinal; percentual só com a base registrada", () => {
    const up = add({ addendumType: "quantitativo", newValue: 1250 });
    expect(up).toMatchObject({ "decisoes.aditivoAcrescimoQuantitativo": true, "aditivo.valorAcrescimo": 25000, "aditivo.justificativaAcrescimo": "Motivo registrado.", "decisoes.aditivoReflexoFinanceiro": true });
    expect(up["aditivo.percentualAcrescimo"]).toBeUndefined();
    expect(add({ addendumType: "quantitativo", newValue: 1250 }, { contract: { "historico.valorInicialAtualizado": 100000 } })["aditivo.percentualAcrescimo"]).toBe(25);
    const down = add({ addendumType: "quantitativo", newValue: 900 }, { contract: { "historico.valorInicialAtualizado": 100000 } });
    expect(down).toMatchObject({ "decisoes.aditivoSupressaoQuantitativa": true, "aditivo.valorSupressao": 10000, "aditivo.percentualSupressao": 10 });
  });
  it("“valor” não é enquadrado pelo sistema (acréscimo ou reequilíbrio é decisão da pessoa)", () => {
    const f = add({ addendumType: "valor", newValue: 1250 });
    expect(f["aditivo.valorAtualizadoPosterior"]).toBe(125000);
    expect(Object.keys(f).filter((k) => /Acrescimo|Supress|Reequilibrio|justificativa/i.test(k))).toEqual([]);
    expect(add({ addendumType: "valor", newValue: 0 })["aditivo.valorAtualizadoPosterior"]).toBeUndefined();
  });
  it("cláusula desmarcada pela pessoa prevalece sobre a que o tipo sugeriria", () => {
    const f = add({ addendumType: "quantitativo", newValue: 1250 }, { instrument: { "decisoes.aditivoAcrescimoQuantitativo": false } });
    expect(f["aditivo.valorAcrescimo"]).toBeUndefined();
    expect(f["aditivo.listaAlteracoes"]).toBeUndefined();
  });
  it("valor registrado antes do último instrumento formalizado ⇒ nenhuma conta sobre base vencida", () => {
    const stale = { contract: { valorAtual: 100000, "historico.valorInicialAtualizado": 100000 } };
    const ta1 = prior({ subtype: "quantitativo", newValue: 1200 });
    for (const newValue of [1500, 1100]) {
      const f = add({ addendumType: "quantitativo", newValue }, stale, [ta1]);
      expect(Object.keys(f).filter((k) => /Acrescimo|Supress|reflexo/i.test(k))).toEqual([]);
      expect(f["aditivo.valorAtualizadoPosterior"]).toBe(newValue * 100);
    }
    expect(add({}, stale, [ta1])["aditivo.valorAtualizadoPosterior"]).toBeUndefined();
    // Corrigido pela pessoa, volta a calcular: 1.200 → 1.100 é supressão.
    expect(add({ addendumType: "quantitativo", newValue: 1100 }, { contract: { ...stale.contract, valorAtual: 120000 } }, [ta1])).toMatchObject({ "decisoes.aditivoSupressaoQuantitativa": true, "aditivo.valorSupressao": 10000, "aditivo.percentualSupressao": 10 });
  });
  it("reajuste formalizado depois muda a base: sem percentual; prorrogação anterior sem texto: sem vigência presumida", () => {
    const f = add({ addendumType: "quantitativo", newValue: 1500 }, { contract: { "historico.valorInicialAtualizado": 100000 } }, [prior({ kind: "apostilamento", subtype: "reajuste", newValue: 1200 })]);
    expect(f["aditivo.valorAcrescimo"]).toBe(30000);
    expect(f["aditivo.percentualAcrescimo"]).toBeUndefined();
    expect(add({ addendumType: "valor", newValue: 1500 }, {}, [prior({ subtype: "prazo", newValue: 0 })])["aditivo.vigenciaPosterior"]).toBeUndefined();
  });
  it("valor vigente ambíguo ⇒ nenhuma conta", () => {
    const f = add({ addendumType: "quantitativo", newValue: 1500 }, {}, [prior(), prior({ kind: "apostilamento", subtype: "reajuste", newValue: 1250 })]);
    expect(f["aditivo.valorAcrescimo"]).toBeUndefined();
    expect(f["decisoes.aditivoAcrescimoQuantitativo"]).toBeUndefined();
  });
  it("apostilamento: reajuste, valor e descrição registrados; gestor não vira reajuste", () => {
    expect(byPath(apostilleFacts({ apostille: { sequence: 1, kind: "reajuste", description: "Reajuste\nanual", newValue: 1050 } }))).toEqual({ "decisoes.apostilaReajuste": true, "apostila.valorPosterior": 105000, "apostila.listaRegistros": ["Reajuste anual"] });
    expect(byPath(apostilleFacts({ apostille: { sequence: 1, kind: "gestor", description: "Troca", newValue: 0 } }))).toEqual({ "apostila.listaRegistros": ["Troca"] });
  });
  it("apostilamento de gestor ou fiscal: a designação registrada entra na lista, sem repetir a descrição nem trocar os papéis", () => {
    const list = (o: object) => byPath(apostilleFacts({ apostille: { sequence: 1, kind: "gestor", description: "Troca", newValue: 0, ...o } }))["apostila.listaRegistros"];
    expect(list({ newManager: "Novo Gestor" })).toEqual(["Troca", "designação de Novo Gestor como gestor do contrato"]);
    expect(list({ kind: "fiscal", newInspector: "Nova Fiscal", newManager: "Outro" })).toEqual(["Troca", "designação de Nova Fiscal como fiscal do contrato"]);
    expect(list({ description: "Designa NOVO GESTOR", newManager: "Novo Gestor" })).toEqual(["Designa NOVO GESTOR"]);
    expect(list({ kind: "reajuste", newManager: "Novo Gestor" })).toEqual(["Troca"]);
  });
  it("o que depende de conta ou de conferência não é transcrição: fica como sugestão, fora da primeira minuta", () => {
    const natureOf = (addendumType: string, instrument: Record<string, unknown> = {}) => addendumFacts({ contract: CONTRACT, prior: [], addendum: { sequence: 1, addendumType, justification: "M.", newValue: 1250, newTerm: "" }, recorded: { instrument, contract: {} } }).find((f) => f.path === "aditivo.listaAlteracoes")?.nature;
    expect(natureOf("quantitativo")).toBe("CALCULADO");
    expect(natureOf("prazo")).toBe("REGISTRADO");
    expect(contractFacts({ contract: CONTRACT, prior: [], directContractor: null, items: [] }).find((f) => f.path === "historico.instrumentosAnteriores")?.note).toMatch(/Confira/);
    expect(contractAssignmentFacts({ ...CONTRACT, inspector: " " }).map((f) => [f.path, f.value])).toEqual([["gestorContrato", "Gestor sintético"]]);
  });
  it("todos os fatos dos termos são aceitos pelos catálogos reais", () => {
    const facts = addendumFacts({ contract: CONTRACT, prior: [], addendum: { sequence: 1, addendumType: "quantitativo", justification: "M.", newValue: 1250, newTerm: "" }, recorded: { instrument: {}, contract: { "historico.valorInicialAtualizado": 100000 } } });
    expect(matchRegisteredFacts({ vars: vars("termo-aditivo"), facts, current: {}, includeConditional: true })).toHaveLength(facts.length);
    const ap = apostilleFacts({ apostille: { sequence: 1, kind: "reajuste", description: "D", newValue: 1 } });
    expect(matchRegisteredFacts({ vars: vars("termo-apostilamento"), facts: ap, current: {} })).toHaveLength(3);
  });
});

it("zero, negativo e não numérico não são valores registrados", () => {
  expect([0, -1, NaN, null, undefined].map(reaisToCents)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  expect(reaisToCents(1234.56)).toBe(123456);
});
