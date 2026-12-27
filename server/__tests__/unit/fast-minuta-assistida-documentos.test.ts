/** LICIGOV-FAST MINUTA ASSISTIDA 01 — políticas do ETP, do TR e do Edital: o que cada campo aceita e o que é recusado. Puro. */
import { describe, expect, it } from "vitest";
import { interpretProposals, proposalModeOf, type ProposalPolicy } from "../../domain/dfdFieldProposalContract";
import { EDITAL_PROPOSAL_POLICY } from "../../domain/documentProposalPolicies/edital";
import { ETP_PROPOSAL_POLICY, TR_PROPOSAL_POLICY } from "../../domain/documentFieldProposals";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";

const run = (policy: ProposalPolicy, campo: string, valor: string, evidencia: string, source: string | null = evidencia) =>
  interpretProposals([{ campo, valor, evidencia }], { pending: [{ name: campo, label: campo, type: "text" }], registered: [], source, facts: "", policy });
const value = (...a: Parameters<typeof run>) => run(...a).proposals[0]?.value ?? null;

describe("fatos de entrega", () => {
  const TERM = "contratacao.prazoExecucao";
  const DELIVERY = "O fornecimento será em entrega única, no prazo de 15 dias, no Almoxarifado Fictício.";
  it.each([TR_PROPOSAL_POLICY, EDITAL_PROPOSAL_POLICY])("copiam só o que o trecho de entrega diz", (policy) => {
    expect(value(policy, TERM, "15 dias", DELIVERY)).toBe("15 dias");
    expect(value(policy, "contratacao.formaFornecimento", "entrega única", DELIVERY)).toBe("entrega única");
    expect(value(policy, "contratacao.localEntrega", "Almoxarifado Fictício", DELIVERY)).toBe("Almoxarifado Fictício");
    expect(value(policy, TERM, "20 dias", DELIVERY)).toBeNull();
    expect(value(policy, TERM, "15 dias", DELIVERY, null)).toBeNull();
  });
  it.each([
    ["30 dias", "O pagamento ocorrerá em 30 dias após a entrega."],
    ["12 meses", "A vigência será de 12 meses, com execução parcelada."],
    ["90 dias", "O material terá garantia de 90 dias contados da entrega."],
    ["5 dias", "A proposta deverá ser entregue em 5 dias."],
  ])("outro prazo do documento não vira prazo de entrega: %s", (valor, trecho) => {
    for (const policy of [TR_PROPOSAL_POLICY, EDITAL_PROPOSAL_POLICY]) expect(value(policy, TERM, valor, trecho)).toBeNull();
  });
});

describe("trecho recortado pela IA ou de outro assunto", () => {
  it.each([
    ["contratacao.prazoExecucao", "30 dias", "30 dias após a entrega"],
    ["contratacao.localEntrega", "setor de compras", "após a entrega no setor de compras"],
    ["contratacao.prazoExecucao", "45 dias", "O fornecedor atual entrega em 45 dias"],
    ["contratacao.marcoInicialExecucao", "recebimento da nota fiscal", "contado do recebimento da nota fiscal"],
    ["contratacao.marcoInicialExecucao", "assinatura do contrato", "A vigência será contada a partir da assinatura do contrato"],
    ["contratacao.marcoInicialExecucao", "assinatura do contrato", "a partir da assinatura do contrato"],
    ["processo.quadroItensContratacao", "15 dias", "no prazo de 15 dias"],
    ["processo.quadroItensContratacao", "20 resmas", "Restam em estoque 20 resmas de papel"],
    ["processo.quadroItensContratacao", "100 resmas de papel a R$ 25,00 cada", "Aquisição de 100 resmas de papel a R$ 25,00 cada"],
  ])("%s não aceita %s de: %s", (campo, valor, trecho) => {
    expect(value(TR_PROPOSAL_POLICY, campo, valor, trecho)).toBeNull();
  });
  it("o pedido legítimo continua aceito", () => {
    const start = "A entrega será em 15 dias, contados do recebimento da ordem de fornecimento.";
    expect(value(TR_PROPOSAL_POLICY, "contratacao.prazoExecucao", "15 dias", start)).toBe("15 dias");
    expect(value(TR_PROPOSAL_POLICY, "contratacao.marcoInicialExecucao", "recebimento da ordem de fornecimento", start)).toBe("recebimento da ordem de fornecimento");
    const items = "Solicitamos a aquisição de 120 resmas de papel A4 e 300 canetas azuis.";
    expect(value(TR_PROPOSAL_POLICY, "processo.quadroItensContratacao", "120 resmas de papel A4 e 300 canetas azuis", items)).not.toBeNull();
  });
});

describe("sugestões técnicas", () => {
  it.each([
    ["etp.descricaoSolucao", "A solução escolhida é o fornecimento parcelado, a mais vantajosa após comparação com as alternativas."],
    ["etp.descricaoSolucao", "O material deve atender às normas ABNT, conforme pesquisa de mercado realizada pelo órgão."],
    ["etp.criteriosSustentabilidade", "Exigir certificação do Inmetro para todos os materiais entregues ao órgão."],
    ["etp.quadroAlternativas", "Foi feita pesquisa com três fornecedores e a compra direta se mostrou a melhor alternativa."],
    ["etp.mapaRiscos", "Risco de atraso, já que o contrato anterior registrou o preço de R$ 10,00 por unidade."],
    ["etp.providenciasPrevias", "A contratação foi aprovada pela autoridade competente e pode seguir para a licitação."],
    ["etp.cicloVidaObjeto", "O material deve ser guardado em local seco e reposto a cada 45 dias pela unidade."],
  ])("não afirmam norma, consulta, preço, aprovação nem número novo: %s", (campo, valor) => {
    const got = value(ETP_PROPOSAL_POLICY, campo, valor, "");
    // Número sem fonte vira pendência dentro do próprio texto; os demais casos são descartados inteiros.
    if (got !== null) { expect(got).toContain("[REVISAR"); expect(got).not.toMatch(/a cada 45 dias/); }
    if (campo !== "etp.cicloVidaObjeto") expect(got).toBeNull();
  });
  it("texto genérico é aceito e identificado como sem apoio em documento", () => {
    const r = run(ETP_PROPOSAL_POLICY, "etp.impactosAmbientais", "O uso e o descarte do material podem gerar resíduos de papel e de embalagem.", "");
    expect(r.proposals[0]).toMatchObject({ kind: "sugestao_tecnica", evidence: { origin: "nenhuma" } });
  });
});

describe("decisões humanas", () => {
  it("mérito, seleção do fornecedor, autoria e justificativas do Edital nunca recebem valor", () => {
    const cases: Array<[ProposalPolicy, readonly string[]]> = [
      [ETP_PROPOSAL_POLICY, ["decisao.etpConclusao", "decisao.etpParcelamento", "etp.justificativaSolucaoEscolhida", "etp.fundamentosConclusao"]],
      [TR_PROPOSAL_POLICY, ["julgamento.formaSelecaoFornecedor", "julgamento.justificativaCriterioJulgamento", "decisao.fundamentacaoEtp", "tr.elaboradorNome"]],
      [EDITAL_PROPOSAL_POLICY, Object.keys(EDITAL_PROPOSAL_POLICY).filter((k) => /justificativa|finalidade/i.test(k))],
    ];
    for (const [policy, names] of cases) {
      expect(names.length).toBeGreaterThan(0);
      for (const n of names) {
        expect(proposalModeOf(n, policy), n).toBe("human");
        expect(value(policy, n, "Texto proposto pela IA para uma decisão que cabe à pessoa responsável.", "Texto do ofício sintético sobre a decisão."), n).toBeNull();
      }
    }
  });
});

it("todo campo da política do Edital existe em cada modelo de Edital: variável do catálogo ou trecho do modelo", () => {
  const editais = MODEL_PACKAGES.filter((m) => m.modelKey.startsWith("EDITAL_"));
  expect(editais.length).toBeGreaterThan(0);
  for (const m of editais) {
    const vars = new Set(m.catalog.vars.map((v) => v.name));
    const ast = JSON.stringify(m);
    for (const n of Object.keys(EDITAL_PROPOSAL_POLICY)) expect(vars.has(n) || ast.includes(`"slotKey":"${n}"`), `${m.modelKey} ${n}`).toBe(true);
  }
});
