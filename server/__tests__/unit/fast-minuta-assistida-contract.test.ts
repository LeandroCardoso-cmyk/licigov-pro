/** LICIGOV-FAST MINUTA ASSISTIDA 01 — contrato puro: sugestão técnica sem fato e texto da proposta no lugar da lacuna. */
import { describe, expect, it } from "vitest";
import { interpretProposals, type ProposalPolicy } from "../../domain/dfdFieldProposalContract";
import { DOCUMENT_PROPOSAL_KINDS, DOCUMENT_PROPOSAL_PROFILES } from "../../domain/documentFieldProposals";
import { SUGGESTION_KINDS, SUGGESTION_MARK, isSuggestible, suggestionText } from "../../domain/institutionalTemplates/assistedDraft";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";

const POLICY: ProposalPolicy = { "x.tecnico": { mode: "technical", question: "?", instruction: "o usual" }, "x.decisao": { mode: "human", question: "?" } };
const pending = [{ name: "x.tecnico", label: "Técnico", type: "text" }, { name: "x.decisao", label: "Decisão", type: "text" }];
const run = (valor: string, campo = "x.tecnico", evidencia = "") => interpretProposals([{ campo, valor, evidencia }], { pending, registered: [], source: null, facts: "", policy: POLICY });

describe("sugestão técnica", () => {
  it("aceita texto genérico, identificado como sem apoio em documento", () => {
    const r = run("O material deve ser conservado em local seco e protegido, conforme o uso comum desse tipo de produto");
    expect(r.proposals).toMatchObject([{ name: "x.tecnico", kind: "sugestao_tecnica", evidence: { origin: "nenhuma", excerpt: "" } }]);
  });
  it.each([
    "Foi realizada consulta a fornecedores do ramo e o material atende à necessidade do órgão.",
    "A pesquisa de preço demonstra que o valor estimado é compatível com o praticado no mercado.",
    "O produto deve atender à norma técnica ABNT aplicável e possuir certificação do fabricante.",
    "A contratação é viável e deve ser aprovada pela autoridade competente do órgão requisitante.",
    "O julgamento deve adotar o pregão com critério de julgamento pelo menor preço por item.",
    "O objeto não se aplica a critérios de sustentabilidade e por isso nada será exigido aqui.",
    "Há dotação orçamentária suficiente para a despesa com a aquisição do material pretendido.",
    "A Secretaria aprova a solução e autoriza o prosseguimento da contratação.",
    "O julgamento se dará pelo menor valor global e a disputa será aberta.",
    "A participação é exclusiva para microempresas e empresas de pequeno porte da região.",
    "O contratado deve apresentar registro no conselho profissional e capital social integralizado.",
    "O contratado deve comprovar experiência anterior em fornecimento semelhante ao órgão.",
    "O contratado, regularmente habilitado e idôneo, fornece o material conforme pedido.",
    "O contratado deve manter sede ou filial no Município para atender aos chamados.",
    "O contratado deve entregar papel da linha Alfa ou Beta em caixas lacradas.",
    "A solução é a que melhor atende às necessidades da Secretaria e apresenta o melhor custo-benefício.",
    "O estoque da Secretaria está esgotado e as escolas estão sem material de expediente.",
    "O contratado deve entregar o objeto em uma semana e repor em meia hora qualquer falta.",
    "A Administração consulta regularmente os fornecedores locais e recebe respostas favoráveis ao objeto.",
    "O contratado deve manter registro no CREA ou no CAU durante todo o fornecimento do material.",
    "O contratado deve possuir patrimônio líquido compatível com o porte do fornecimento pretendido.",
    "A empresa precisa estar localizada no Município para atender aos chamados da unidade.",
    "Somente poderão participar empresas que já atendem outros órgãos da administração.",
    "O contratado precisa comprovar ter fornecido objeto semelhante a outro órgão público.",
    "O licitante deve apresentar atestado de capacidade para fornecer o material pretendido.",
  ])("descarta afirmação que exige fonte ou decisão: %s", (texto) => {
    const r = run(texto);
    expect(r.proposals).toEqual([]);
    expect(r.gaps.map((g) => g.name)).toContain("x.tecnico");
  });
  it.each([
    "O contratado deve entregar o material em embalagem original, íntegra e lacrada, e substituir o que estiver em desconformidade.",
    "O contratante deve conferir a quantidade e a qualidade do material no recebimento e registrar as ocorrências.",
    "O papel deve ser guardado em local seco e, após o uso, encaminhado à coleta seletiva para reciclagem.",
    "Os documentos usuais são a nota fiscal, o termo de recebimento e o atesto do fiscal.",
    "O fiscal confere a entrega, registra as ocorrências e comunica as desconformidades ao contratado.",
  ])("mantém texto usual do ramo: %s", (texto) => { expect(run(texto).proposals).toHaveLength(1); });
  it("forma de entrega só é citada com fonte; opções a avaliar podem citar as formas possíveis", () => {
    const text = "A entrega única no almoxarifado tende a concentrar o frete e pode reduzir o custo do fornecimento.";
    expect(run(text).proposals).toEqual([]);
    expect(interpretProposals([{ campo: "x.tecnico", valor: text, evidencia: "" }], { pending, registered: [], source: "O material será recebido em entrega única.", facts: "", policy: POLICY }).proposals).toHaveLength(1);
    expect(run("Alternativas a avaliar: compra com entrega única e compra com entregas parceladas ao longo do ano.").proposals).toHaveLength(1);
  });
  it("número sem fonte nunca sai como afirmação e decisão humana nunca recebe valor", () => {
    expect(run("O recebimento deve conferir ao menos 30 unidades de cada tipo de material entregue.").proposals[0]?.value ?? "").not.toMatch(/(?<!REVISAR: )30/);
    expect(run("O objeto será contratado em um único fornecimento para todas as unidades.", "x.decisao").proposals).toEqual([]);
  });
});

const def = (type: string, extra: Partial<VariableDef2> = {}): VariableDef2 => ({ name: "x", type, source: "PROCESS", renderable: true, ...extra }) as VariableDef2;
describe("redação apoiada em trecho", () => {
  const W: ProposalPolicy = { "x.redacao": { mode: "writing", question: "?" } };
  const write = (valor: string, evidencia: string) => interpretProposals([{ campo: "x.redacao", valor, evidencia }], { pending: [{ name: "x.redacao", label: "Redação", type: "text" }], registered: [], source: evidencia, facts: "", policy: W }).proposals;
  it.each([
    "Foi realizada pesquisa de mercado com fornecedores da região e a contratação é viável e a mais vantajosa.",
    "O parecer jurídico concluiu pela regularidade da contratação por pregão eletrônico.",
    "Não há fracionamento de despesa e os licitantes habilitados comprovaram regularidade.",
  ])("trecho qualquer não sustenta ato, pesquisa ou conclusão: %s", (texto) => { expect(write(texto, "Solicitamos a aquisição de papel A4 para a Secretaria.")).toEqual([]); });
  it.each([
    ["Foi realizada pesquisa com fornecedores da região, que confirmaram a disponibilidade do material.", "O estoque de papel foi consumido no semestre."],
    ["Foram consultados fornecedores da região para atender as escolas municipais.", "As escolas foram atendidas com o estoque existente."],
    ["A lei exige que a unidade mantenha o estoque de leite sempre abastecido.", "A unidade precisa repor o estoque de leite."],
    ["O estoque de papel da unidade está esgotado e precisa de reposição imediata.", "O estoque de papel não está esgotado, mas precisa de reposição."],
  ])("palavra solta do trecho não libera outra afirmação: %s", (texto, trecho) => { expect(write(texto, trecho)).toEqual([]); });
  it("o que está escrito no próprio trecho pode ser reescrito", () => {
    expect(write("A unidade informa que o estoque de papel está esgotado e precisa ser reposto.", "O estoque de papel está esgotado.")).toHaveLength(1);
  });
});

describe("fato extraído com sentido trocado", () => {
  const policy = DOCUMENT_PROPOSAL_PROFILES.tr.policy;
  const fact = (campo: string, valor: string, source: string, evidencia = source) => interpretProposals([{ campo, valor, evidencia }], { pending: [{ name: campo, label: campo, type: "text" }], registered: [], source, facts: "", policy }).proposals;
  it("forma de entrega negada, preço sem R$ e compra passada não viram fato", () => {
    expect(fact("contratacao.formaFornecimento", "entrega parcelada", "Não será aceita entrega parcelada do material.")).toEqual([]);
    expect(fact("contratacao.formaFornecimento", "entrega única", "O fornecimento será em entrega única.")).toHaveLength(1);
    for (const priced of ["500 resmas de papel A4 a 25,90 reais cada", "500 resmas de papel A4, valor unitário 25,90, total 12.950,00"]) expect(fact("processo.quadroItensContratacao", priced, priced)).toEqual([]);
    expect(fact("processo.quadroItensContratacao", "500 resmas de papel A4", "No ano passado foram compradas 500 resmas de papel A4.", "500 resmas de papel A4")).toEqual([]);
    for (const past of ["Em 2025 a Secretaria adquiriu 300 caixas de papel.", "O Município comprou 500 resmas de papel A4.", "Não solicitamos 500 resmas de papel A4.", "Já recebemos 500 resmas de papel A4."]) expect(fact("processo.quadroItensContratacao", /\d+ \p{L}+ de papel/u.exec(past)![0], past)).toEqual([]);
    expect(fact("contratacao.prazoExecucao", "15 dias", "O prazo de entrega será de 15 dias, não prorrogável.")).toHaveLength(1);
    expect(fact("processo.quadroItensContratacao", "20 tubos de 2,50 m", "Solicitamos 20 tubos de 2,50 m.")).toHaveLength(1);
  });
});

describe("texto da proposta na minuta", () => {
  it("respeita o tipo: data ISO, opção do catálogo e prazo só quando copiado do documento", () => {
    expect(suggestionText(def("date"), "2027-06-30", "fato_extraido")).toMatch(/30/);
    expect(suggestionText(def("date"), "fim de junho", "fato_extraido")).toBeNull();
    expect(suggestionText(def("enum", { enumValues: ["a", "b"] }), "c", "fato_extraido")).toBeNull();
    expect(suggestionText(def("duration"), "15 dias", "fato_extraido")).toBe("15 dias");
    expect(suggestionText(def("duration"), "15 dias", "sugestao_tecnica")).toBeNull();
    expect(suggestionText(def("table", { source: "ITEMS" as VariableDef2["source"] }), "10 unidades", "sugestao_redacao")).toBeNull();
  });
  it("dinheiro, sim/não e documento oficial nunca recebem proposta; todo tipo de proposta mantém a emissão recusada", () => {
    for (const type of ["money", "boolean", "official_document_ref"]) expect(isSuggestible(def(type))).toBe(false);
    for (const k of SUGGESTION_KINDS) expect(SUGGESTION_MARK[k]).toMatch(/^\[REVISAR: /);
  });
  it("marcação, quebra de linha e título no texto da IA não viram estrutura do documento", () => {
    const text = suggestionText(def("text"), "# Título\n\n| a | b |\nTexto comum da proposta", "sugestao_redacao")!;
    expect(text).not.toMatch(/\n|^#/);
  });
});

it("política: decisão, aprovação, designação e classificação nunca recebem valor da IA em nenhum documento", () => {
  for (const kind of DOCUMENT_PROPOSAL_KINDS) {
    for (const [name, policy] of Object.entries(DOCUMENT_PROPOSAL_PROFILES[kind].policy)) {
      if (/^(decisao|julgamento)\.|atoDesignacao|equipePlanejamento|titularUnidade|elaborador|grauPrioridade|normasTecnicas|naturezaObjeto|[Oo]rcament/.test(name)) expect(policy.mode, `${kind}:${name}`).toBe("human");
      if (policy.mode !== "human") expect(policy.instruction ?? name, `${kind}:${name}`).toBeTruthy();
    }
  }
});
