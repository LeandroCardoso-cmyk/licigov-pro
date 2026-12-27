/** Pesquisa de Preços — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import { REQUESTING_UNIT_POLICY, type ProposalPolicy } from "../dfdFieldProposalContract";
import { human } from "./human";

/**
 * Preço, fonte, fornecedor consultado, período, método e situação de cada preço nunca são propostos pela IA: vêm do cadastro das cotações ou da
 * pessoa. A IA só copia a unidade e as quantidades do documento da demanda e sugere o texto da economia de escala.
 */
export const PESQUISA_PRECOS_PROPOSAL_POLICY: ProposalPolicy = {
  "processo.secretariaRequisitante": REQUESTING_UNIT_POLICY,
  // Trecho com valor em reais não serve: o quadro de itens da pesquisa não recebe preço vindo do ofício.
  "processo.quadroItensContratacao": { mode: "fact", question: "Quais itens, unidades e quantidades serão pesquisados?", instruction: "os itens com quantidade e unidade, copiados do documento, sem preço", cue: /^(?!.*(?:r\$|\d\s*reais|,\d{2}\b))(?=.*\d).*\p{L}{2}/iu, min: 6, max: 1000 },
  // Sugestão técnica (não redação livre): o contrato comum descarta nela preço, valor, mercado, consulta e fornecedor, ainda que o ofício os traga.
  "pesquisaPrecos.analiseEscalaLocal": { mode: "technical", question: "Que economia de escala e que condições do local de entrega ou execução influenciam o preço?", instruction: "como a quantidade, a forma e o local de entrega podem influenciar o custo do fornecimento, em linguagem condicional, sem número e sem citar preço, mercado, pesquisa ou fornecedor" },
  "pesquisaPrecos.quadroFontes": human("Quais fontes foram consultadas? Cadastre as cotações na Pesquisa de Preços."),
  "pesquisaPrecos.quadroParametros": human("Quais parâmetros do art. 23, § 1º, foram utilizados e por que os demais não foram?"),
  "pesquisaPrecos.justificativaParametros": human("Por que esta combinação de parâmetros?"),
  "pesquisaPrecos.metodoCalculo": human("O preço de referência será a média, a mediana ou o menor preço?"),
  "pesquisaPrecos.justificativaMetodo": human("Por que este método de cálculo?"),
  "pesquisaPrecos.periodoPesquisa": human("Em que período a pesquisa foi realizada?"),
  "pesquisaPrecos.justificativaEscolhaFornecedores": human("Por que estes fornecedores foram consultados?"),
  "pesquisaPrecos.justificativaMenosDeTresPrecos": human("Que tentativas foram feitas e por que manter a estimativa com menos de três preços?"),
  "pesquisaPrecos.responsavelNome": human("Quem é responsável pela pesquisa de preços?"),
  "pesquisaPrecos.responsavelCargo": human("Qual o cargo de quem é responsável pela pesquisa?"),
  "politica.criteriosAnaliseCriticaPrecos": human("Que critério define preço inexequível ou excessivo?"),
};
