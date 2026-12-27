/** Afirmações de fato dos modelos preparatórios (ETP e Pesquisa de Preços) e o registro que as sustenta. */
import { isRecorded, NO_EVIDENCE_FIELD, type ClaimValues, type UnprovenClaimRule } from "./unprovenClaimTypes";

const rowsOf = (v: ClaimValues, name: string): readonly Readonly<Record<string, unknown>>[] => (Array.isArray(v[name]) ? (v[name] as Readonly<Record<string, unknown>>[]) : []);
/** Os cinco incisos do art. 23, § 1º, cada um com o uso decidido e a fonte consultada ou o motivo de não usar. */
const everyParameterExamined = (v: ClaimValues): boolean => {
  const rows = rowsOf(v, "pesquisaPrecos.quadroParametros");
  const complete = rows.filter((r) => isRecorded(r.inciso) && (r.utilizado === true ? isRecorded(r.fontesConsultadas) : r.utilizado === false && isRecorded(r.motivoNaoUso)));
  return complete.length === rows.length && new Set(rows.map((r) => String(r.inciso).trim().toUpperCase())).size === 5;
};
/** Cada fonte do quadro traz a situação do preço (válido ou excluído, com o motivo): sem ela, o preço foi obtido, mas não analisado. */
const everyPriceAnalysed = (v: ClaimValues): boolean => {
  const rows = rowsOf(v, "pesquisaPrecos.quadroFontes");
  return rows.length > 0 && rows.every((r) => isRecorded(r.situacao));
};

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
  {
    paragraph: "Foram examinados todos os parâmetros do art. 23, § 1º, da Lei nº 14.133/2021, adotados de forma combinada ou não, com o seguinte resultado:",
    claims: [{
      claim: "Foram examinados todos os parâmetros do art. 23, § 1º, da Lei nº 14.133/2021, adotados de forma combinada ou não, com o seguinte resultado:",
      before: "Parâmetros do art. 23, § 1º, da Lei nº 14.133/2021: ", missing: "exame dos cinco parâmetros ainda sem uso, fonte ou motivo registrados", proven: everyParameterExamined,
    }],
  },
  {
    paragraph: "Solicitação formal. A cotação foi solicitada formalmente a cada fornecedor, com a mesma descrição dos itens, as quantidades, o local de entrega ou de execução, as condições de fornecimento e o prazo para resposta, por meio de {{pesquisaPrecos.meioSolicitacaoCotacao}}.",
    claims: [{
      claim: "A cotação foi solicitada formalmente a cada fornecedor, com a mesma descrição dos itens, as quantidades, o local de entrega ou de execução, as condições de fornecimento e o prazo para resposta, por meio de ",
      after: " Meio: ", missing: "solicitação formal da cotação ainda sem meio registrado", proven: (v) => isRecorded(v["pesquisaPrecos.meioSolicitacaoCotacao"]),
    }],
  },
  {
    // LACUNA DO MODELO: os números de consultados e de respostas não dizem que os pedidos e as respostas foram juntados, e não há campo para isso.
    paragraph: "Resultado. Foram consultados {{pesquisaPrecos.numeroFornecedoresConsultados}} fornecedores, dos quais {{pesquisaPrecos.numeroRespostas}} apresentaram orçamento. Os pedidos, as respostas e a ausência de resposta estão registrados no processo.",
    claims: [{
      claim: "Os pedidos, as respostas e a ausência de resposta estão registrados no processo", missing: "juntada dos pedidos, das respostas e da ausência de resposta a conferir", proven: NO_EVIDENCE_FIELD,
    }],
  },
  {
    paragraph: "Análise crítica. Os preços obtidos foram analisados criticamente, item a item, e excluídos os que se mostraram inexequíveis, excessivamente elevados, desatualizados ou referentes a objeto, quantidade ou condição de fornecimento não comparáveis, segundo os seguintes critérios: {{politica.criteriosAnaliseCriticaPrecos}}.",
    claims: [{
      claim: "Os preços obtidos foram analisados criticamente, item a item, e excluídos os que se mostraram inexequíveis, excessivamente elevados, desatualizados ou referentes a objeto, quantidade ou condição de fornecimento não comparáveis, segundo os seguintes critérios: ",
      after: " Critérios: ", missing: "análise crítica dos preços ainda sem a situação de cada fonte registrada", proven: everyPriceAnalysed,
    }],
  },
]);
