/** TR — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import type { ProposalPolicy } from "../dfdFieldProposalContract";
import { human } from "./human";

export const TR_PROPOSAL_POLICY: ProposalPolicy = {
  "tr.especificacaoTecnicaDetalhada": { mode: "fact", question: "Qual a especificação técnica do objeto?", instruction: "a especificação técnica, copiada do documento", min: 20, max: 400 },
  "tr.requisitosQualidadeDesempenho": { mode: "writing", documentOnly: true, question: "Que requisitos de qualidade e desempenho o objeto deve atender?", instruction: "os requisitos de qualidade e desempenho que o documento descreve, sem exigência nova" },
  "tr.garantiaProduto": { mode: "fact", question: "Que garantia, manutenção ou assistência técnica será exigida?", instruction: "a garantia ou assistência exigida, copiada do documento", cue: /garantia|assist[êe]ncia|manuten/i, min: 8, max: 400 },
  "tr.rotinasExecucaoServico": { mode: "fact", question: "Quais são as rotinas de execução do serviço?", instruction: "as rotinas de execução, copiadas do documento", cue: /rotina|execu|frequ[êe]ncia|hor[áa]rio/i, min: 15, max: 400 },
  "contratacao.criterioMedicao": human("Como a execução será medida?", /medi[çc]/i),
  "contratacao.documentosLiquidacao": human("Que documentos serão exigidos para a liquidação?", /nota\s+fiscal|liquida/i),
  "contratacao.obrigacoesEspecificasContratado": human("Que obrigações são próprias do contratado neste objeto?", /contratad|obriga/i),
  "contratacao.obrigacoesEspecificasContratante": human("Que obrigações são próprias do contratante neste objeto?", /contratante|obriga/i),
  "contratacao.rotinaFiscalizacao": human("Como será a rotina de fiscalização?", /fiscal/i),
  "julgamento.formaSelecaoFornecedor": human("Qual a forma de seleção do fornecedor?", /preg[ãa]o|concorr|sele[çc]/i),
  "julgamento.justificativaFormaSelecao": human("Por que essa forma de seleção?", /sele[çc]/i),
  "julgamento.justificativaCriterioJulgamento": human("Por que esse critério de julgamento?", /julgament|crit[ée]rio/i),
  "decisao.fundamentacaoEtp": human("O TR se apoia no ETP integral, em extrato ou não há ETP?", /etp|estudo/i),
  "tr.elaboradorNome": human("Quem elabora o TR?"),
  "tr.elaboradorCargo": human("Qual o cargo de quem elabora o TR?"),
};
