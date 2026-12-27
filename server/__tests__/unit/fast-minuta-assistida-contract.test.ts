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
    "O licitante deve apresentar atestado de capacidade para fornecer o material pretendido.",
  ])("descarta afirmação que exige fonte ou decisão: %s", (texto) => {
    const r = run(texto);
    expect(r.proposals).toEqual([]);
    expect(r.gaps.map((g) => g.name)).toContain("x.tecnico");
  });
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
