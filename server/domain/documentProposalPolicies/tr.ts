/** TR — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import { REQUESTING_UNIT_POLICY, type ProposalPolicy } from "../dfdFieldProposalContract";
import { human } from "./human";
import { CONTRACTING_PARTY_DUTIES, CONTRACTOR_DUTIES, DELIVERY_POLICIES, ITEMS_AS_WRITTEN, SOLUTION_LIFE_CYCLE, SUSTAINABILITY } from "./shared";

export const TR_PROPOSAL_POLICY: ProposalPolicy = {
  "processo.secretariaRequisitante": REQUESTING_UNIT_POLICY,
  "processo.quadroItensContratacao": ITEMS_AS_WRITTEN,
  ...DELIVERY_POLICIES,
  "etp.descricaoSolucao": { mode: "writing", question: "Qual é a solução contratada, como um todo?", instruction: "a solução pedida como um todo, a partir do objeto e do que a fonte descreve (fornecimento, entrega e uso), como proposta a confirmar e sem afirmar que foi escolhida, comparada ou considerada vantajosa" },
  "etp.cicloVidaObjeto": SOLUTION_LIFE_CYCLE,
  "etp.criteriosSustentabilidade": SUSTAINABILITY,
  "tr.especificacaoTecnicaDetalhada": { mode: "fact", question: "Qual a especificação técnica do objeto?", instruction: "a especificação técnica, copiada do documento", min: 20, max: 400 },
  "tr.requisitosQualidadeDesempenho": { mode: "writing", documentOnly: true, question: "Que requisitos de qualidade e desempenho o objeto deve atender?", instruction: "os requisitos de qualidade e desempenho que o documento descreve, sem exigência nova" },
  "tr.garantiaProduto": { mode: "fact", question: "Que garantia, manutenção ou assistência técnica será exigida?", instruction: "a garantia ou assistência exigida, copiada do documento", cue: /garantia|assist[êe]ncia|manuten/i, min: 8, max: 400 },
  "tr.rotinasExecucaoServico": { mode: "fact", question: "Quais são as rotinas de execução do serviço?", instruction: "as rotinas de execução, copiadas do documento", cue: /rotina|execu|frequ[êe]ncia|hor[áa]rio/i, min: 15, max: 400 },
  "contratacao.obrigacoesEspecificasContratado": CONTRACTOR_DUTIES,
  "contratacao.obrigacoesEspecificasContratante": CONTRACTING_PARTY_DUTIES,
  "contratacao.rotinaFiscalizacao": { mode: "technical", question: "Como será a rotina de fiscalização?", instruction: "a rotina de fiscalização usual para esse tipo de objeto: o que conferir, como registrar e como tratar a desconformidade, sem nomear fiscal" },
  "contratacao.criterioMedicao": { mode: "technical", question: "Como a execução será medida?", instruction: "a forma usual de medir a execução desse tipo de objeto, como proposta a confirmar, sem prazo nem percentual" },
  "contratacao.documentosLiquidacao": { mode: "technical", question: "Que documentos serão exigidos para a liquidação?", instruction: "os documentos usuais para comprovar a entrega e permitir a liquidação, como proposta a confirmar" },
  "julgamento.formaSelecaoFornecedor": human("Qual a forma de seleção do fornecedor?", /preg[ãa]o|concorr|sele[çc]/i),
  "julgamento.justificativaFormaSelecao": human("Por que essa forma de seleção?", /sele[çc]/i),
  "julgamento.justificativaCriterioJulgamento": human("Por que esse critério de julgamento?", /julgament|crit[ée]rio/i),
  "decisao.fundamentacaoEtp": human("O TR se apoia no ETP integral, em extrato ou não há ETP?", /etp|estudo/i),
  "tr.elaboradorNome": human("Quem elabora o TR?"),
  "tr.elaboradorCargo": human("Qual o cargo de quem elabora o TR?"),
};
