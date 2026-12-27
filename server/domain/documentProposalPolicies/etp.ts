/** ETP — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import type { ProposalPolicy } from "../dfdFieldProposalContract";
import { human } from "./human";

/** Campo fora da lista = decisão humana (nunca recebe valor; a tela mostra a pergunta com o rótulo do catálogo). */
export const ETP_PROPOSAL_POLICY: ProposalPolicy = {
  "etp.descricaoNecessidade": { mode: "writing", question: "Qual problema a contratação resolve, sob a perspectiva do interesse público?", instruction: "o problema a resolver sob a perspectiva do interesse público, sem indicar solução" },
  "etp.situacaoAtual": { mode: "writing", question: "Como a demanda é atendida hoje?", instruction: "a situação atual, só com o que as fontes descrevem" },
  "etp.publicoAtendido": { mode: "writing", question: "Que público ou unidades serão atendidos?", instruction: "o público ou as unidades atendidos" },
  "etp.requisitosContratacao": { mode: "writing", documentOnly: true, question: "Quais requisitos são indispensáveis à solução?", instruction: "os requisitos indispensáveis que o documento descreve, sem marca nem exigência nova" },
  "etp.resultadosPretendidos": { mode: "writing", question: "Que resultados a contratação deve produzir?", instruction: "os resultados pretendidos, sem metas numéricas novas" },
  "etp.memoriaCalculoQuantidades": { mode: "fact", question: "Como as quantidades foram calculadas?", instruction: "a memória de cálculo das quantidades, copiada do documento", cue: /consum|m[ée]dia|anterior|\bbase\b|calcul|estimad|hist[óo]ric|levantament|\bpor\s+(alun|escol|unidad|servidor|m[êe]s)/i, min: 15, max: 400 },
  "etp.documentosSuporteQuantidades": { mode: "fact", question: "Que documentos comprovam as quantidades?", instruction: "os documentos que dão suporte às quantidades, copiados do documento", cue: /document|planilha|relat[óo]rio|anexo|levantament|mapa|controle/i, min: 8, max: 1000 },
  "decisao.dfdContratacoesVinculadas": human("Há contratações correlatas ou interdependentes?", /contrat|ata\b/i),
  "decisao.etpParcelamento": human("O objeto será parcelado?", /parcel|lote|item/i),
  "decisao.etpConclusao": human("A contratação é viável?", /vi[áa]vel|conclus/i),
  "etp.descricaoSolucao": human("Qual solução foi escolhida, como um todo?", /solu[çc]/i),
  "etp.justificativaSolucaoEscolhida": human("Por que esta solução, técnica e economicamente?", /solu[çc]|alternativ/i),
  "etp.criteriosSustentabilidade": human("Que critérios de sustentabilidade se aplicam, ou por que nenhum se aplica?", /sustent|ambient/i),
  "etp.normasTecnicasAplicaveis": human("Que normas técnicas e legais se aplicam ao objeto?", /norma|nbr|abnt|resolu/i),
  "etp.cicloVidaObjeto": human("O que considerar do ciclo de vida do objeto?", /vida|durab|descart/i),
  "etp.equipePlanejamento": human("Quem integra a equipe de planejamento?", /equipe|planejamento/i),
  "etp.atoDesignacaoEquipe": human("Qual ato designou a equipe de planejamento?", /portaria|designa/i),
  "etp.fundamentosConclusao": human("Quais são os fundamentos da conclusão?", /conclus/i),
  "etp.interdependenciasEscala": human("Há interdependência com outras contratações ou ganho de escala?", /escala|contrat/i),
  "dfd.titularUnidadeNome": human("Quem é titular da unidade requisitante?", /secret[áa]ri|titular|diretor/i),
  "dfd.titularUnidadeCargo": human("Qual o cargo de quem é titular da unidade requisitante?", /secret[áa]ri|titular|diretor/i),
};
