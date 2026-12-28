/**
 * CENTRAL-FAST-03 — de quem é o percentual e de que entrega é o prazo. Textos SINTÉTICOS.
 * R1–R5 e P1–P8 são fixtures EQUIVALENTES reconstruídas para esta missão a partir da descrição de E1–E3; não são a reprodução
 * literal do gabarito C de HOM-CENTRAL-FAST-02, que não estava disponível aqui.
 */
import { describe, expect, it } from "vitest";
import { readProposalTerms, readSheetFacts } from "../../domain/bidJudgment/sheetFacts";
import { sureValue } from "../../../client/src/components/judgment/view";
import { page } from "../helpers/exp-v21-a-fixtures";

const bdi = (text: string, ofBidder = true) => readSheetFacts([[page(text, 1, { fileName: "proposta.pdf" })]], ofBidder).bdiPercent;
const delivery = (text: string, reference = false) => readProposalTerms([page(text)], reference).deliveryDays;
const values = (f: { options: readonly { value: unknown }[] } | undefined) => f?.options.map((o) => o.value) ?? [];

describe("BDI: referência de terceiro não é o declarado (R1–R5, equivalentes)", () => {
  it("R1 (E1): título em linha anterior e só o número da referência no arquivo deixa o campo vazio e avisa", () => {
    const f = readSheetFacts([[page("Referência do TCU:\nBDI 26,00%")]]); expect(f.bdiPercent).toBeUndefined(); expect(f.notes.join()).toContain("referência de terceiro");
  });
  it("R2: referência na mesma linha nunca preenche sozinha", () => { expect(sureValue(bdi("BDI referencial do TCU: 26,00%"))).toBeUndefined(); });
  it("R3: referência e BDI próprio no mesmo arquivo ficam com o próprio", () => { const f = bdi("Referência do TCU:\nBDI 26,00%\nComposição do BDI da proposta:\nBDI 22,50%"); expect(values(f)).toEqual(["22.5"]); expect(f!.sure).toBe(true); expect(f!.options[0].source).toMatchObject({ page: 1, fileName: "proposta.pdf" }); });
  it("R4: BDI próprio inequívoco continua preenchendo", () => { for (const t of ["BDI 26,00%", "BDI adotado: 26,00%", "PLANILHA ORÇAMENTÁRIA\nBDI | 26,00%", "Data de referência | 10/2026\nBDI | 26,00%", "Proposta da licitante:\nBDI: 26,00%"]) expect(sureValue(bdi(t))).toBe("26"); });
  it("R5: título que não deixa claro de quem é vira opção com aviso", () => {
    for (const t of ["BDI adotado conforme referência do TCU:\nBDI 26,00%", "O BDI segue a referência do TCU.\nBDI 26,00%", "Limite máximo admitido:\nBDI 26,00%", "Referência do TCU:\nObras de edificação:\nBDI 26,00%", "Referência do TCU:\nEncargos sociais 80,00%\nBDI 26,00%", "BDI 26,00%\n(referência do TCU)"]) { const f = bdi(t)!; expect(f.sure, t).toBe(false); expect(f.options[0], t).toMatchObject({ value: "26" }); expect(f.options[0].doubt, t).not.toBe(""); }
  });
  it("coluna e aba de referência também não são do licitante", () => {
    expect(bdi("Item | Referência TCU\nBDI | 26,00%")).toBeUndefined(); expect(bdi("Aba: Referência TCU\nLinha 1\nLinha 2\nLinha 3\nLinha 4\nLinha 5\nLinha 6\nLinha 7\nBDI | 26,00%")).toBeUndefined();
    expect(sureValue(bdi("Aba: Referência TCU\nBDI | 26,00%\nAba: Composição\nBDI | 22,00%"))).toBe("22");
  });
  it("orçamento da Administração é referência na planilha do licitante e dado próprio no orçamento do certame", () => {
    const t = "Orçamento de referência\nBDI | 25,00%"; expect(bdi(t)).toBeUndefined(); expect(sureValue(bdi(t, false))).toBe("25"); expect(bdi("Referência do TCU:\nBDI 26,00%", false)).toBeUndefined();
  });
  it("encargos sob título de referência seguem a mesma regra; fração, conflito e BDI diferenciado continuam pedindo escolha", () => {
    expect(readSheetFacts([[page("Referência do TCU:\nEncargos sociais, horista: 113,50%")]]).chargesHourPercent).toBeUndefined();
    expect(bdi("BDI | 0,26")).toMatchObject({ sure: false }); expect(bdi("BDI | 26,00%\nBDI | 22,00%")).toMatchObject({ sure: false }); expect(bdi("BDI diferenciado para materiais | 14,00%")).toMatchObject({ sure: false });
  });
  it("auditoria: título e subtítulo pedem conferência; quadro novo depois do número encerra a referência", () => {
    for (const t of ["Referência do TCU:\nComposição do BDI\nBDI | 26,00%", "Orçamento de referência\nPlanilha orçamentária\nBDI | 26,00%", "Composição de BDI - Acórdão TCU 2622/2013\nBDI | 26,00%"]) { expect(bdi(t)?.sure, t).toBe(false); expect(values(bdi(t)), t).toEqual(["26"]); }
    expect(bdi("Referência do TCU:\nBDI | 26,00%\nComposição do BDI\nBDI | 22,50%")).toMatchObject({ sure: true, options: [{ value: "22.5" }] });
  });
  it("auditoria: referência de preços não diz de quem é o BDI", () => {
    for (const t of ["Referência: SINAPI 10/2026\nBDI | 26,00%", "Tabela de referência SINAPI\nBDI | 26,00%", "Preços de referência: SICRO\nBDI: 26,00%"]) expect(sureValue(bdi(t)), t).toBe("26");
    for (const t of ["Orçamento de referência SINAPI\nBDI | 26,00%", "BDI de referência\nBDI | 26,00%"]) expect(sureValue(bdi(t)), t).toBeUndefined();
  });
  const PARTS = "Administração central | 4,00%\nSeguro | 0,40%\nRisco | 0,97%\nGarantia | 0,40%\nDespesas financeiras | 0,59%\nLucro | 7,40%\nTributos | 6,65%\nBDI | 22,12%";
  it.each(["Referência do TCU:\nComposição do BDI\n", "Referência do TCU:\n", "BDI de referência da Administração\n", "Orçamento de referência\nItem | Percentual\n"])("reauditoria: quadro com as sete parcelas não esconde o título: %s", (t) => expect(sureValue(bdi(t + PARTS))).toBeUndefined());
  it.each(["Orçamento base: SINAPI 10/2026", "Planilha de referência: SINAPI 10/2026", "Valor de referência: SINAPI", "Data do orçamento estimado: outubro/2026", "Referência: Prefeitura Municipal de Santa Rita - Concorrência 3/2026"])("conferência final: título que traz a própria informação não descarta o BDI: %s", (t) => expect(values(bdi(`${t}\nBDI: 22,00%`))).toEqual(["22"]));
  it("reauditoria: o mesmo quadro sem título de terceiro continua preenchendo", () => { for (const t of ["", "Composição do BDI\n", "PLANILHA ORÇAMENTÁRIA\nItem | Percentual\n"]) expect(sureValue(bdi(t + PARTS)), t).toBe("22.12"); });
  it.each(["Referência: Concorrência nº 3/2026", "Referência: Processo nº 55/2026", "Referência: Edital 3/2026", "Referência: julho/2026", "ANEXO I - TERMO DE REFERÊNCIA", "Item | Referência | Preço\n1.1 | SINAPI 1234 | 10,00", "Data de referência: 10/2026", "Referência de preços: SINAPI"])("reauditoria: referência ao certame ou aos preços não tira o BDI do licitante: %s", (t) => { const f = readSheetFacts([[page(`PLANILHA ORÇAMENTÁRIA\nObra: Reforma da escola\n${t}\nBDI | 24,18%`)]]); expect(sureValue(f.bdiPercent)).toBe("24.18"); expect(f.notes).toEqual([]); });
  it("título de um arquivo não alcança o outro", () => { expect(sureValue(readSheetFacts([[page("Referência do TCU:", 1, { documentId: "a" })], [page("BDI 26,00%", 1, { documentId: "b" })]]).bdiPercent)).toBe("26"); });
});

describe("Prazo de entrega: só o do objeto (P1–P8, equivalentes)", () => {
  it("P1 (E2): material de divulgação", () => { expect(delivery("Prazo de entrega do material de divulgação: 5 dias")).toBeUndefined(); });
  it("P2 (E3): garantia contratual", () => { expect(delivery("Prazo de entrega da garantia contratual: 10 dias")).toBeUndefined(); });
  it.each([["P3", "Prazo de entrega: 30 dias."], ["P4", "Prazo de entrega do objeto: até 30 (trinta) dias corridos."], ["P4", "Prazo máximo para entrega dos materiais: 30 dias, contados do recebimento da nota de empenho."], ["P4", "Prazo de entrega dos equipamentos será de 30 dias."], ["P4", "Prazo de fornecimento | 30 dias"], ["P4", "Prazo de entrega de até\n30 dias"], ["P4", "Garantia: 12 meses | Prazo de entrega: 30 dias"], ["P4", "Prazo de entrega: 30 dias após a apresentação da garantia contratual."]])("%s: prazo do objeto continua preenchendo: %s", (_, t) => { expect(sureValue(delivery(t))).toBe(30); });
  it("P5: outro prazo junto com o do objeto fica com o do objeto", () => { expect(sureValue(delivery("Prazo de entrega do material de divulgação: 5 dias.\nPrazo de entrega da garantia contratual: 10 dias.\nPrazo de entrega do objeto: 30 dias."))).toBe(30); });
  it("P6: dois prazos do objeto viram escolha", () => { expect(delivery("Prazo de entrega: 30 dias.\nPrazo de entrega dos produtos: 45 dias.")).toMatchObject({ sure: false, options: [{ value: 30 }, { value: 45 }] }); });
  it("P7: dias úteis não são convertidos", () => { expect(delivery("Prazo de entrega: 10 dias úteis.")).toBeUndefined(); });
  it("P8: entrega que não dá para ligar ao objeto pede conferência", () => {
    for (const t of ["Prazo de entrega da primeira parcela: 15 dias", "Material de divulgação:\nPrazo de entrega: 5 dias", "Garantia contratual: prazo de entrega de 10 dias", "Prazo de entrega dos equipamentos e manuais: 30 dias"]) { const f = delivery(t)!; expect(f.sure, t).toBe(false); expect(f.options[0].doubt, t).toContain("confira"); }
  });
  it("complemento depois do número e rótulo seguinte também contam", () => {
    for (const t of ["Prazo de entrega: 5 dias para o material de divulgação", "Prazo de entrega: 10 dias, para a garantia contratual", "Prazo de entrega: imediata\nPagamento: 30 dias", "Prazo de entrega (material de divulgação): 5 dias"]) expect(sureValue(delivery(t)), t).toBeUndefined();
  });
  it("auditoria: complemento solto e outra entrega citada antes pedem conferência", () => {
    for (const t of ["Prazo de entrega: 5 dias (material de divulgação)", "Prazo de entrega: 5 dias - material de divulgação", "Material de divulgação: 500 folders\nPrazo de entrega: 5 dias", "Garantia contratual de 5%\nPrazo de entrega: 10 dias", "Prazo de entrega dos folders: 5 dias", "Item 2 - Material de divulgação\nQuantidade: 200\nPrazo de entrega: 5 dias", "Prazo de entrega: 5 dias para os cartazes", "Prazo de entrega: 5 dias do material de divulgação"]) expect(delivery(t)?.sure, t).toBe(false);
  });
  it.each(["Prazo de entrega das cadeiras: 30 dias", "Prazo de entrega dos computadores: 30 dias", "Prazo de entrega (em dias corridos): 30 dias", "Forma de pagamento: à vista\nPrazo de entrega: 30 dias", "Garantia: 12 meses\nPrazo de entrega: 30 dias", "Condições de pagamento: conforme edital | Prazo de entrega: 30 dias", "Prazo de entrega: 30 dias - Garantia: 12 meses", "Prazo de entrega: 30 dias (conforme cronograma)", "Pagamento conforme edital\nPrazo de entrega: 30 dias", "Prazo de entrega: 30 dias do recebimento da nota de empenho", "Prazo de entrega: 30 dias para todos os itens"])("auditoria: prazo inequívoco do objeto continua preenchendo: %s", (t) => { expect(sureValue(delivery(t))).toBe(30); });
  it("a mesma regra vale para o edital, na referência do certame", () => { expect(delivery("Prazo de entrega da garantia contratual: 10 dias", true)).toBeUndefined(); expect(sureValue(delivery("Prazo de entrega: 30 dias.", true))).toBe(30); });
});

it("mesma entrada, mesma saída", () => { const t = "Referência do TCU:\nBDI 26,00%\nProposta:\nBDI 22,50%"; expect(readSheetFacts([[page(t)]])).toEqual(readSheetFacts([[page(t)]])); });
