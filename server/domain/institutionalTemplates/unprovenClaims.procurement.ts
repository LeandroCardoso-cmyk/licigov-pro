/** Afirmações de fato dos modelos preparatórios da Licitação (ETP) e o registro que as sustenta. */
import { isRecorded, type UnprovenClaimRule } from "./unprovenClaimTypes";

export const PROCUREMENT_UNPROVEN_CLAIMS: readonly UnprovenClaimRule[] = Object.freeze([
  {
    paragraph: "A contratação é compatível com as leis orçamentárias e com o planejamento do Município: {{dfd.alinhamentoPlanejamento}}.",
    claims: [{
      claim: "A contratação é compatível com as leis orçamentárias e com o planejamento do Município: ", after: " Planejamento: ",
      missing: "compatibilidade com as leis orçamentárias e com o planejamento ainda sem informação registrada no processo", proven: (v) => isRecorded(v["dfd.alinhamentoPlanejamento"]),
    }],
  },
  {
    paragraph: "Metodologia. A estimativa do valor foi elaborada na forma do art. 23 da Lei nº 14.133/2021, com os parâmetros e as fontes descritos no documento {{pesquisaPrecos.referencia}}, que contém os preços unitários referenciais, as memórias de cálculo e os documentos que lhe dão suporte.",
    claims: [{
      claim: "A estimativa do valor foi elaborada na forma do art. 23 da Lei nº 14.133/2021, com os parâmetros e as fontes descritos no documento ",
      after: " A estimativa segue o art. 23 da Lei nº 14.133/2021, com os parâmetros e as fontes a descrever no documento ",
      missing: "estimativa do valor ainda sem relatório oficial de pesquisa de preços", proven: (v) => isRecorded(v["pesquisaPrecos.referencia"]),
    }, {
      claim: ", que contém os preços unitários referenciais, as memórias de cálculo e os documentos que lhe dão suporte", before: "; ",
      missing: "preços unitários, memórias de cálculo e documentos de suporte a reunir no relatório", proven: (v) => isRecorded(v["pesquisaPrecos.referencia"]),
    }],
  },
]);
