/** ETP — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import { REQUESTING_UNIT_POLICY, type ProposalPolicy } from "../dfdFieldProposalContract";
import { human } from "./human";
import { ITEMS_AS_WRITTEN, SOLUTION_LIFE_CYCLE, SUSTAINABILITY } from "./shared";

/** Campo fora da lista = decisão humana (nunca recebe valor; a tela mostra a pergunta com o rótulo do catálogo). */
export const ETP_PROPOSAL_POLICY: ProposalPolicy = {
  "processo.secretariaRequisitante": REQUESTING_UNIT_POLICY,
  "processo.quadroItensContratacao": ITEMS_AS_WRITTEN,
  "dfd.consequenciasNaoAtendimento": { mode: "writing", question: "O que acontece se a demanda não for atendida?", instruction: "as consequências do não atendimento, em linguagem condicional" },
  "etp.descricaoNecessidade": { mode: "writing", question: "Qual problema a contratação resolve, sob a perspectiva do interesse público?", instruction: "o problema a resolver sob a perspectiva do interesse público, sem indicar solução" },
  "etp.situacaoAtual": { mode: "writing", question: "Como a demanda é atendida hoje?", instruction: "a situação atual, só com o que as fontes descrevem" },
  "etp.publicoAtendido": { mode: "writing", question: "Que público ou unidades serão atendidos?", instruction: "o público ou as unidades atendidos" },
  "etp.requisitosContratacao": { mode: "writing", documentOnly: true, question: "Quais requisitos são indispensáveis à solução?", instruction: "os requisitos indispensáveis que o documento descreve, sem marca nem exigência nova" },
  "etp.resultadosPretendidos": { mode: "writing", question: "Que resultados a contratação deve produzir?", instruction: "os resultados pretendidos, sem metas numéricas novas" },
  "etp.memoriaCalculoQuantidades": { mode: "fact", question: "Como as quantidades foram calculadas?", instruction: "a memória de cálculo das quantidades, copiada do documento", cue: /consum|m[ée]dia|anterior|\bbase\b|calcul|estimad|hist[óo]ric|levantament|\bpor\s+(alun|escol|unidad|servidor|m[êe]s)/i, min: 15, max: 400 },
  "etp.documentosSuporteQuantidades": { mode: "fact", question: "Que documentos comprovam as quantidades?", instruction: "os documentos que dão suporte às quantidades, copiados do documento", cue: /document|planilha|relat[óo]rio|anexo|levantament|mapa|controle/i, min: 8, max: 1000 },
  "etp.manutencaoAssistencia": { mode: "fact", question: "Que manutenção ou assistência técnica será exigida?", instruction: "a manutenção ou assistência técnica exigida, copiada do documento", cue: /assist[êe]ncia|manuten/i, min: 8, max: 400 },
  "etp.descricaoSolucao": { mode: "writing", question: "Qual solução atende à necessidade, como um todo?", instruction: "a solução pedida como um todo, a partir do objeto e do que a fonte descreve (fornecimento, entrega e uso), como proposta a confirmar e sem afirmar que foi escolhida, comparada ou considerada vantajosa" },
  "etp.quadroAlternativas": { mode: "technical", question: "Que alternativas de solução foram avaliadas?", instruction: "as alternativas de solução a avaliar para esse tipo de objeto, começando por \"Alternativas a avaliar:\", sem indicar escolha, resultado nem fornecedor" },
  "etp.cicloVidaObjeto": SOLUTION_LIFE_CYCLE,
  "etp.criteriosSustentabilidade": SUSTAINABILITY,
  "etp.impactosAmbientais": { mode: "technical", question: "Que impactos ambientais a contratação pode causar?", instruction: "os impactos ambientais que esse tipo de objeto pode causar no uso e no descarte" },
  "etp.medidasMitigadoras": { mode: "technical", question: "Que medidas reduzem esses impactos?", instruction: "as medidas usuais para reduzir os impactos ambientais desse tipo de objeto" },
  "etp.providenciasPrevias": { mode: "technical", question: "Que providências a Administração precisa adotar antes do contrato?", instruction: "as providências internas a adotar antes da contratação desse tipo de objeto (local, conferência e guarda), como tarefas a cumprir e nunca como já cumpridas" },
  "etp.mapaRiscos": { mode: "technical", question: "Quais são os riscos da contratação e como tratá-los?", instruction: "os riscos usuais desse tipo de contratação e o tratamento de cada um, sem classificar probabilidade nem impacto" },
  "decisao.dfdContratacoesVinculadas": human("Há contratações correlatas ou interdependentes?", /contrat|ata\b/i),
  "decisao.etpParcelamento": human("O objeto será parcelado?", /parcel|lote|item/i),
  "decisao.etpConclusao": human("A contratação é viável?", /vi[áa]vel|conclus/i),
  "etp.justificativaSolucaoEscolhida": human("Por que esta solução, técnica e economicamente?", /solu[çc]|alternativ/i),
  "etp.normasTecnicasAplicaveis": human("Que normas técnicas e legais se aplicam ao objeto?", /norma|nbr|abnt|resolu/i),
  "etp.equipePlanejamento": human("Quem integra a equipe de planejamento?", /equipe|planejamento/i),
  "etp.atoDesignacaoEquipe": human("Qual ato designou a equipe de planejamento?", /portaria|designa/i),
  "etp.fundamentosConclusao": human("Quais são os fundamentos da conclusão?", /conclus/i),
  "etp.interdependenciasEscala": human("Há interdependência com outras contratações ou ganho de escala?", /escala|contrat/i),
  "dfd.titularUnidadeNome": human("Quem é titular da unidade requisitante?", /secret[áa]ri|titular|diretor/i),
  "dfd.titularUnidadeCargo": human("Qual o cargo de quem é titular da unidade requisitante?", /secret[áa]ri|titular|diretor/i),
};
